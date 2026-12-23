import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AGENT_SOURCE_RETENTION_DAYS,
  PRIVATE_FILE_MAX_BYTES,
  PRIVATE_UPLOADS_PER_HOUR,
  TASK_SUBMISSION_MIME_TYPES,
  type PrivateFileDto,
  type PrivateFilePurpose,
  type PrivateFileUrlDto,
  type PrivateUploadDto,
} from '@pvh/shared';
import type { Request, Response } from 'express';
import { can } from '../../common/guards/permission.js';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { readLimitedBody } from '../../common/utils/read-limited-body.js';
import { stripHtml } from '../../common/utils/sanitize-content.js';
import type { PrivateFile } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { LocalPrivateStorageService } from '../../infrastructure/storage/local-private-storage.service.js';
import { SNIFF_BYTES } from '../../infrastructure/storage/media-types.js';
import { contentDisposition, PrivateStorageService } from '../../infrastructure/storage/private-storage.service.js';
import { ATTACHMENT_KEY, ATTACHMENT_TYPES, attachmentTypeByMime, newAttachmentKey } from '../../infrastructure/storage/private-types.js';
import type { PresignPrivateInput } from './dto/private-files.dto.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Loại tệp mỗi mục đích nhận (kiểm cả lúc xin URL lẫn sau khi nhận dạng nội dung).
const PURPOSE_MIME: Record<PrivateFilePurpose, readonly string[]> = {
  TASK_SUBMISSION: TASK_SUBMISSION_MIME_TYPES,
  ANNOUNCEMENT: ATTACHMENT_TYPES.map((t) => t.mime),
  // Bước 39: tài liệu gửi cho Trợ lý AI (chỉ tài liệu, không ảnh: ảnh vẫn đi luồng media của bài viết).
  AGENT_SOURCE: ATTACHMENT_TYPES.filter((t) => t.kind === 'DOCUMENT').map((t) => t.mime),
};
const PURPOSE_HINT: Record<PrivateFilePurpose, string> = {
  TASK_SUBMISSION: 'PDF, DOCX, XLSX hoặc ảnh JPEG, PNG, WebP',
  ANNOUNCEMENT: 'PDF, DOCX, XLSX, PPTX hoặc ảnh JPEG, PNG, WebP, GIF',
  AGENT_SOURCE: 'PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx)',
};

const SOURCE_RETENTION_MS = AGENT_SOURCE_RETENTION_DAYS * DAY_MS;

// Ai được tải tệp cho mục đích nào (kiểm trước khi đọc input khác).
function mayUpload(user: AuthUser, purpose: PrivateFilePurpose): boolean {
  if (purpose === 'TASK_SUBMISSION') return can(user, 'task:read:own') || can(user, 'task:read:all') || can(user, 'task:assign');
  // Tài liệu cho Trợ lý AI dùng để soạn bài: cùng quyền với tải ảnh của bài viết.
  if (purpose === 'AGENT_SOURCE') return can(user, 'post:create');
  return can(user, 'announcement:send');
}

// Bước 37 – tệp nghiệp vụ trong KHO RIÊNG TƯ (bài nộp của việc, tệp/ảnh của thông báo). Một đường tải lên:
// presign → trình duyệt PUT thẳng lên kho → complete (HEAD + magic bytes, sai thì xoá). Feature sở hữu tệp (tasks,
// announcements) tự kiểm tra người xem rồi mới gọi `readUrl`; URL ký sẵn không bao giờ vào log, audit hay CSDL.
@Injectable()
export class PrivateFilesService {
  private readonly logger = new Logger(PrivateFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: PrivateStorageService,
    private readonly limits: RateLimitService,
  ) {}

  async presign(user: AuthUser, input: PresignPrivateInput): Promise<PrivateUploadDto> {
    if (!mayUpload(user, input.purpose)) throw new ForbiddenException('Bạn không được tải tệp lên cho mục này');
    const type = attachmentTypeByMime(input.mimeType);
    if (!type || !PURPOSE_MIME[input.purpose].includes(type.mime)) {
      throw new BadRequestException(`Chỉ nhận ${PURPOSE_HINT[input.purpose]}`);
    }
    const { count, retryAfterSec } = await this.limits.increment('private-upload', user.id, 3600);
    if (count > PRIVATE_UPLOADS_PER_HOUR) {
      throw new HttpException(`Bạn tải lên quá nhiều tệp, thử lại sau ${Math.ceil(retryAfterSec / 60)} phút`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const key = newAttachmentKey(type);
    const row = await this.prisma.privateFile.create({
      data: {
        key,
        purpose: input.purpose,
        ownerId: BigInt(user.id),
        filename: safeFilename(input.filename, type.ext),
        mimeType: type.mime,
        size: BigInt(input.size),
      },
    });
    const upload = await this.files.presignPut({ id: row.id.toString(), key, mimeType: type.mime, size: input.size, route: 'files' });
    return { id: row.id.toString(), uploadUrl: upload.uploadUrl, headers: upload.headers, expiresAt: upload.expiresAt.toISOString() };
  }

  // Driver local: nhận PUT tại uploadUrl (token HMAC thay chữ ký R2, không cần đăng nhập).
  async receiveLocalUpload(id: string, token: string, req: Request, res: Response): Promise<void> {
    if (!(this.files instanceof LocalPrivateStorageService)) throw new NotFoundException('Không tìm thấy');
    const claims = this.files.verifyToken(token, 'put', ATTACHMENT_KEY);
    if (!claims || claims.id !== id || !claims.size) throw new ForbiddenException('Liên kết tải lên không hợp lệ hoặc đã hết hạn');
    if (req.get('content-type')?.split(';')[0].trim().toLowerCase() !== claims.mimeType) {
      throw new BadRequestException('Content-Type không khớp với khai báo');
    }
    const row = await this.prisma.privateFile.findFirst({ where: { id: parseId(id), key: claims.key, status: 'PENDING' } });
    if (!row) throw new NotFoundException('Không tìm thấy yêu cầu tải lên');
    const body = await readLimitedBody(req, res, claims.size);
    if (body.length !== claims.size) throw new BadRequestException('Tệp nhỏ hơn kích thước đã khai báo');
    await this.files.putObject(claims.key, body);
  }

  // Kiểm tệp đã lên kho: có thật, đúng kích thước, đúng loại theo nội dung. Sai thì xoá object và bản ghi.
  async complete(user: AuthUser, id: string): Promise<PrivateFileDto> {
    const row = await this.prisma.privateFile.findUnique({ where: { id: parseId(id) } });
    if (!row || row.ownerId?.toString() !== user.id) throw new NotFoundException('Không tìm thấy tệp');
    if (row.status === 'READY') return toPrivateFileDto(row);
    const reject = async (message: string): Promise<never> => {
      await this.files.delete(row.key).catch(() => undefined);
      await this.prisma.privateFile.delete({ where: { id: row.id } }).catch(() => undefined);
      throw new BadRequestException(message);
    };
    const head = await this.files.head(row.key);
    if (!head) throw new BadRequestException('Chưa thấy tệp được tải lên');
    if (head.size !== Number(row.size) || head.size > PRIVATE_FILE_MAX_BYTES) return reject('Kích thước tệp không khớp với khai báo');
    const declared = attachmentTypeByMime(row.mimeType);
    const bytes = await this.files.readHead(row.key, declared?.needsFullFile ? head.size : SNIFF_BYTES);
    const detected = bytes ? ATTACHMENT_TYPES.find((t) => t.matches(bytes)) : undefined;
    if (!detected || detected.mime !== row.mimeType) {
      return reject(`Nội dung tệp không đúng loại đã khai báo (chỉ nhận ${PURPOSE_HINT[row.purpose as PrivateFilePurpose]})`);
    }
    const updated = await this.prisma.privateFile.update({ where: { id: row.id }, data: { status: 'READY' } });
    return toPrivateFileDto(updated);
  }

  // Tệp READY của chính người này, đúng mục đích và chưa gắn vào đâu. Id lạ, chưa tải xong, của người khác → 400 nêu rõ.
  async claim(user: AuthUser, ids: string[], purpose: PrivateFilePurpose): Promise<PrivateFile[]> {
    if (ids.length === 0) return [];
    const wanted = [...new Set(ids)].map((i) => parseId(i));
    const rows = await this.prisma.privateFile.findMany({
      where: {
        id: { in: wanted },
        ownerId: BigInt(user.id),
        purpose,
        status: 'READY',
        submissionFiles: { none: {} },
        announcementFiles: { none: {} },
      },
    });
    if (rows.length !== wanted.length) {
      throw new BadRequestException('Có tệp không hợp lệ: chưa tải xong, đã dùng ở chỗ khác hoặc không phải của bạn');
    }
    return wanted.map((w) => rows.find((r) => r.id === w)!);
  }

  // Bước 39: lưu tệp đã có trong bộ nhớ (bot Telegram tải về) vào kho riêng tư, cùng kiểm tra loại thật như luồng tải lên.
  // Dùng cho tài liệu gửi Trợ lý AI; tệp tự xoá sau AGENT_SOURCE_RETENTION_DAYS ngày (cleanupStale).
  async createFromBuffer(user: AuthUser, buffer: Buffer, filename: string, purpose: PrivateFilePurpose): Promise<PrivateFile> {
    if (!mayUpload(user, purpose)) throw new ForbiddenException('Bạn không được tải tệp lên cho mục này');
    if (buffer.length === 0 || buffer.length > PRIVATE_FILE_MAX_BYTES) {
      throw new BadRequestException(`Tệp phải nhỏ hơn ${PRIVATE_FILE_MAX_BYTES / 1024 / 1024} MB`);
    }
    const type = ATTACHMENT_TYPES.find((t) => t.matches(buffer));
    if (!type || !PURPOSE_MIME[purpose].includes(type.mime)) throw new BadRequestException(`Chỉ nhận ${PURPOSE_HINT[purpose]}`);
    const { count, retryAfterSec } = await this.limits.increment('private-upload', user.id, 3600);
    if (count > PRIVATE_UPLOADS_PER_HOUR) {
      throw new HttpException(`Bạn tải lên quá nhiều tệp, thử lại sau ${Math.ceil(retryAfterSec / 60)} phút`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const key = newAttachmentKey(type);
    await this.files.putObject(key, buffer, type.mime);
    try {
      return await this.prisma.privateFile.create({
        data: {
          key,
          purpose,
          ownerId: BigInt(user.id),
          filename: safeFilename(filename, type.ext),
          mimeType: type.mime,
          size: BigInt(buffer.length),
          status: 'READY',
        },
      });
    } catch (err) {
      await this.files.delete(key).catch(() => undefined);
      throw err;
    }
  }

  // Bước 39: tài liệu (AGENT_SOURCE) READY của chính người này, còn trong hạn giữ. Id lạ hoặc của người khác → 404 chung.
  async ownedSources(user: AuthUser, ids: string[], now = new Date()): Promise<PrivateFile[]> {
    if (ids.length === 0) return [];
    const wanted = [...new Set(ids)].map((i) => parseId(i));
    const rows = await this.prisma.privateFile.findMany({
      where: {
        id: { in: wanted },
        ownerId: BigInt(user.id),
        purpose: 'AGENT_SOURCE',
        status: 'READY',
        createdAt: { gt: new Date(now.getTime() - SOURCE_RETENTION_MS) },
      },
    });
    if (rows.length !== wanted.length) throw new NotFoundException('Không tìm thấy tài liệu (có thể đã quá hạn giữ 7 ngày)');
    return wanted.map((w) => rows.find((r) => r.id === w)!);
  }

  // Đọc toàn bộ tệp (đã kiểm người đọc ở nơi gọi). Dùng để đọc chữ tài liệu hoặc chép sang kho công khai khi được yêu cầu.
  async readBuffer(file: PrivateFile): Promise<Buffer> {
    const bytes = await this.files.readHead(file.key, Number(file.size));
    if (!bytes || bytes.length !== Number(file.size)) throw new NotFoundException('Không đọc được tệp trong kho');
    return bytes;
  }

  // Gọi SAU KHI feature đã kiểm tra người xem được đọc tệp này.
  async readUrl(file: PrivateFile, download = true): Promise<PrivateFileUrlDto> {
    const read = await this.files.presignGet({
      id: file.id.toString(),
      key: file.key,
      mimeType: file.mimeType,
      download,
      filename: file.filename,
      route: 'files',
    });
    return { url: read.url, expiresAt: read.expiresAt.toISOString() };
  }

  // Driver local: đọc tệp bằng token `get` đã ký (route GET /private-files/files/:id).
  async resolveLocalFile(id: string, token: string) {
    if (!(this.files instanceof LocalPrivateStorageService)) throw new NotFoundException('Không tìm thấy tệp');
    const claims = this.files.verifyToken(token, 'get', ATTACHMENT_KEY);
    if (!claims || claims.id !== id) throw new ForbiddenException('Liên kết đọc không hợp lệ hoặc đã hết hạn');
    const exists = await this.prisma.privateFile.count({ where: { id: parseId(id), key: claims.key, status: 'READY' } });
    if (!exists) throw new NotFoundException('Không tìm thấy tệp');
    return {
      root: this.files.dir,
      name: claims.key,
      mime: claims.mimeType,
      disposition: contentDisposition(!!claims.download, claims.filename ?? 'tep'),
    };
  }

  // Xoá bản ghi + object khi nghiệp vụ bỏ tệp (vd. xoá việc). Bản ghi tệp không bị xoá dây chuyền theo việc, nên gọi hàm này.
  async purge(ids: bigint[]): Promise<void> {
    if (ids.length === 0) return;
    const rows = await this.prisma.privateFile.findMany({ where: { id: { in: ids } }, select: { id: true, key: true } });
    for (const r of rows) await this.files.delete(r.key).catch(() => undefined);
    await this.prisma.privateFile.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  }

  // Dọn tệp mồ côi (job dọn media): PENDING quá 1 ngày, hoặc READY quá 1 ngày mà không gắn vào bài nộp/thông báo nào.
  // Bước 39: tài liệu gửi Trợ lý AI (AGENT_SOURCE) không bao giờ được gắn, giữ 7 ngày rồi xoá.
  async cleanupStale(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - DAY_MS);
    const stale = await this.prisma.privateFile.findMany({
      where: {
        OR: [
          { createdAt: { lt: before }, status: 'PENDING' },
          {
            createdAt: { lt: before },
            status: 'READY',
            purpose: { not: 'AGENT_SOURCE' },
            submissionFiles: { none: {} },
            announcementFiles: { none: {} },
            // Tệp thư viện: của tài liệu, hoặc của đề xuất (đề xuất bị từ chối/hết hạn chỉ còn dòng ghi băm, tệp thật đã xoá).
            libraryItem: { is: null },
            pendingLibraryItem: { is: null },
            candidate: { is: null },
            candidateCover: { is: null },
            candidateAnswer: { is: null },
          },
          { createdAt: { lt: new Date(now.getTime() - SOURCE_RETENTION_MS) }, purpose: 'AGENT_SOURCE' },
        ],
      },
      select: { id: true, key: true },
      take: 500,
    });
    for (const f of stale) {
      try {
        await this.files.delete(f.key);
        await this.prisma.privateFile.delete({ where: { id: f.id } });
      } catch (err) {
        this.logger.warn(`Không dọn được tệp riêng tư ${f.id}: ${describeError(err)}`);
      }
    }
    return stale.length;
  }
}

export function toPrivateFileDto(row: PrivateFile): PrivateFileDto {
  return { id: row.id.toString(), filename: row.filename, mimeType: row.mimeType, size: Number(row.size) };
}

// Tên hiển thị khi tải về: bỏ thẻ, ký tự điều khiển, dấu đường dẫn; luôn đúng đuôi theo loại thật.
function safeFilename(name: string, ext: string): string {
  const printable = stripHtml(name).replace(/[\s\S]/g, (c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? '' : c));
  const base = printable
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/\.[^.]*$/, '')
    .trim()
    .slice(0, 180);
  return `${base || 'tep'}.${ext}`;
}
