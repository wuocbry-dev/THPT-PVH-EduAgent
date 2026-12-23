import type { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  MEDIA_KIND_NAMES,
  POST_GALLERY_MAX,
  POST_IMAGE_DEFAULT_LAYOUT,
  mediaMaxBytes,
  type MediaDto,
  type MediaKind,
  type MediaPresignDto,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import {
  IMAGE_SIZE_FULL_READ_MAX,
  IMAGE_SIZE_HEAD_BYTES,
  isJpeg,
  readImageSize,
  type ImageSize,
} from '../../common/utils/image-dimensions.js';
import { parseId } from '../../common/utils/parse-id.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import {
  detectMediaType,
  mediaTypeByMime,
  newStorageKey,
  SNIFF_BYTES,
  STORAGE_KEY,
} from '../../infrastructure/storage/media-types.js';
import { LocalStorageService } from '../../infrastructure/storage/local-storage.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import type { PresignInput } from './dto/media.dto.js';
import { kindOfMime, OF_KIND, toMediaFile, type MediaFile } from './media-file.js';
import { withHistoryPurge } from '../../infrastructure/database/purge-history.js';

const MAX_LIST = 60;
// Mỗi người chỉ được giữ tối đa ngần này yêu cầu tải lên chưa hoàn tất (chống tạo bản ghi rác).
const MAX_PENDING_PER_USER = 20;
// Bản ghi chờ quá thời gian này mà chưa hoàn tất thì bị dọn.
export const PENDING_TTL_MS = 60 * 60 * 1000;

export interface ActionMeta {
  ip?: string;
  channel?: AuditChannel;
}

// Quyền tải lên mặc định (ảnh/video cho bài viết). Thư viện số truyền kiểm tra riêng khi tải ảnh bìa.
export type UploadPermissionCheck = (user: AuthUser) => void;
const canUploadForPosts: UploadPermissionCheck = (user) => assertPermission(user, 'post:create');

const UNSUPPORTED =
  'Chỉ chấp nhận ảnh JPEG, PNG, WebP, GIF, video MP4, WebM hoặc tệp PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx)';

// Bài còn giữ liên kết tới media nên không cho xoá file.
const PROTECTED_POST_STATUSES = ['PUBLISHED', 'SCHEDULED'] as const;

// F13 – ảnh và video. Mọi file đi qua StorageService (R2 hoặc local); server không bao giờ tin Content-Type
// do client gửi: loại thật được nhận dạng bằng magic bytes ở bước hoàn tất.
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly storage: StorageService,
  ) {}

  // Bước 1 của luồng tải lên: tạo bản ghi chờ + URL ký sẵn để trình duyệt PUT thẳng lên kho.
  async presign(
    user: AuthUser,
    input: PresignInput,
    meta: ActionMeta = {},
    check: UploadPermissionCheck = canUploadForPosts,
    opts: { forSite?: boolean } = {},
  ): Promise<MediaPresignDto> {
    check(user);
    const type = mediaTypeByMime(input.mimeType);
    if (!type) {
      throw new BadRequestException(UNSUPPORTED);
    }
    this.assertSize(type.kind, input.size);

    const pending = await this.prisma.media.count({
      where: { uploadedBy: BigInt(user.id), status: 'PENDING' },
    });
    if (pending >= MAX_PENDING_PER_USER) {
      throw new ConflictException('Có quá nhiều file đang tải lên dở dang, vui lòng thử lại sau ít phút');
    }

    const key = newStorageKey(type);
    const row = await this.prisma.media.create({
      data: {
        storageKey: key,
        status: 'PENDING',
        mimeType: type.mime,
        size: BigInt(input.size),
        forSite: opts.forSite ?? false,
        uploadedBy: BigInt(user.id),
      },
    });
    const media = this.file(row);
    const upload = await this.storage.presignPut({
      id: media.id.toString(),
      key,
      mimeType: type.mime,
      size: input.size,
    });
    await this.record(user, 'media.presign', media, meta, { kind: media.kind, mimeType: media.mimeType, size: media.size });
    return {
      id: media.id.toString(),
      uploadUrl: upload.uploadUrl,
      headers: upload.headers,
      expiresAt: upload.expiresAt.toISOString(),
    };
  }

  // Driver local: nhận PUT file từ trình duyệt tại uploadUrl của presign. Xác thực bằng token HMAC (id + khoá + MIME +
  // kích thước, hết hạn 10 phút), không cần đăng nhập. Driver r2 không có endpoint này (trình duyệt PUT thẳng lên R2).
  async receiveLocalUpload(id: string, token: string, contentType: string | undefined, body: Readable): Promise<void> {
    if (!(this.storage instanceof LocalStorageService)) throw new NotFoundException('Không tìm thấy');
    const claims = this.storage.verifyToken(token);
    if (!claims || claims.id !== id) throw new ForbiddenException('Liên kết tải lên không hợp lệ hoặc đã hết hạn');
    if (contentType?.split(';')[0].trim().toLowerCase() !== claims.mimeType) {
      throw new BadRequestException('Content-Type không khớp với khai báo');
    }
    const media = await this.prisma.media.findFirst({
      where: { id: parseId(id), storageKey: claims.key, status: 'PENDING' },
    });
    if (!media) throw new NotFoundException('Không tìm thấy yêu cầu tải lên');

    // Đọc đúng `size` byte đã khai báo; nhiều hơn thì dừng ngay (không đệm cả file lớn vào bộ nhớ).
    // Không dùng `for await` vì thoát sớm sẽ huỷ socket trước khi kịp trả lỗi 413 cho client.
    const chunks: Buffer[] = [];
    let received = 0;
    await new Promise<void>((done, fail) => {
      body.on('data', (chunk: Buffer) => {
        received += chunk.length;
        if (received > claims.size) {
          body.removeAllListeners('data');
          body.pause();
          fail(new PayloadTooLargeException('File lớn hơn kích thước đã khai báo'));
          return;
        }
        chunks.push(chunk);
      });
      body.on('end', done);
      body.on('error', fail);
    });
    if (received !== claims.size) throw new BadRequestException('File nhỏ hơn kích thước đã khai báo');
    await this.storage.putObject(claims.key, Buffer.concat(chunks), claims.mimeType);
  }

  // Bước 3: kiểm tra object thật sự có trên kho, đúng kích thước và đúng loại (magic bytes). Sai thì xoá object + bản ghi.
  async complete(
    user: AuthUser,
    id: string,
    meta: ActionMeta = {},
    check: UploadPermissionCheck = canUploadForPosts,
  ): Promise<MediaDto> {
    check(user);
    const media = await this.ownedOrThrow(user, id);
    if (media.status === 'READY') return toMediaDto(media);

    const reject = async (message: string, reason: string): Promise<never> => {
      await this.discard(media);
      await this.record(user, 'media.reject', media, meta, { reason }, false);
      throw new BadRequestException(message);
    };

    const head = await this.storage.head(media.storageKey);
    if (!head) {
      // Chưa tải lên: giữ bản ghi chờ để người dùng thử lại trong thời hạn URL.
      throw new BadRequestException('Chưa thấy file được tải lên');
    }
    if (head.size !== media.size) {
      return reject('Kích thước file không khớp với khai báo', 'size_mismatch');
    }
    // DOCX/XLSX/PPTX phải đọc cả tệp (mục lục ZIP nằm ở cuối); dung lượng đã giới hạn 20 MB khi xin URL.
    // Bước 50: ảnh đọc thêm phần đầu tệp để lấy kích thước (JPEG: SOF có thể nằm sau EXIF).
    const declared = mediaTypeByMime(media.mimeType);
    const headBytes = declared?.needsFullFile
      ? media.size
      : declared?.kind === 'IMAGE'
        ? Math.min(media.size, IMAGE_SIZE_HEAD_BYTES)
        : SNIFF_BYTES;
    const bytes = await this.storage.readHead(media.storageKey, headBytes);
    const detected = bytes ? detectMediaType(bytes) : undefined;
    if (!detected || detected.mime !== media.mimeType) {
      return reject('Nội dung file không đúng loại đã chọn (hoặc là tệp có macro, tệp nén thường)', 'content_mismatch');
    }
    const size = detected.kind === 'IMAGE' && bytes ? await this.imageSizeOf(media.storageKey, media.size, bytes) : null;

    const { count } = await this.prisma.media.updateMany({
      where: { id: media.id, status: 'PENDING' },
      data: { status: 'READY', width: size?.width ?? null, height: size?.height ?? null },
    });
    const ready = this.file(await this.prisma.media.findUniqueOrThrow({ where: { id: media.id } }));
    if (count === 1) {
      await this.record(user, 'media.upload', ready, meta, {
        url: ready.url,
        kind: ready.kind,
        mimeType: ready.mimeType,
        size: ready.size,
      });
    }
    return toMediaDto(ready);
  }

  // Bước 49: hoàn tất media tải riêng cho banner; id của media thường → 404 (không dùng đường này để hoàn tất file của bài).
  async completeSite(user: AuthUser, id: string, meta: ActionMeta, check: UploadPermissionCheck): Promise<MediaFile> {
    check(user);
    const found = await this.prisma.media.findFirst({ where: { id: parseId(id), forSite: true }, select: { id: true } });
    if (!found) throw new NotFoundException('Không tìm thấy file');
    await this.complete(user, id, meta, check);
    return this.file(await this.prisma.media.findUniqueOrThrow({ where: { id: found.id } }));
  }

  // Tạo bản ghi từ dữ liệu phía server (vd. bot Telegram nhận ảnh): tự nhận dạng loại, kiểm tra dung lượng, tải lên kho.
  // Bước 44: `check` cho luồng khác bài viết (ảnh bìa thư viện khi thủ thư/BGH duyệt đề xuất: library:manage).
  async createFromBuffer(
    user: AuthUser,
    buffer: Buffer,
    meta: ActionMeta = {},
    check: UploadPermissionCheck = (u) => assertPermission(u, 'post:create'),
  ): Promise<MediaDto> {
    check(user);
    // Cả tệp đã có trong bộ nhớ nên nhận dạng được cả DOCX/XLSX/PPTX.
    const type = detectMediaType(buffer);
    if (!type) {
      throw new UnsupportedMediaTypeException(UNSUPPORTED);
    }
    this.assertSize(type.kind, buffer.length);

    const key = newStorageKey(type);
    await this.storage.putObject(key, buffer, type.mime);
    let media: MediaFile;
    try {
      const row = await this.prisma.media.create({
        data: {
          storageKey: key,
          status: 'READY',
          mimeType: type.mime,
          size: BigInt(buffer.length),
          uploadedBy: BigInt(user.id),
          // Bước 50: cả tệp đã trong bộ nhớ (ảnh Telegram, ảnh bìa dựng từ PDF…).
          ...(type.kind === 'IMAGE' ? (readImageSize(buffer) ?? {}) : {}),
        },
      });
      media = this.file(row);
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
    await this.record(user, 'media.upload', media, meta, {
      url: media.url,
      kind: media.kind,
      mimeType: media.mimeType,
      size: media.size,
    });
    return toMediaDto(media);
  }

  // Media để gắn vào bài (bot Telegram, tool của agent): chỉ file của chính người dùng và đã hoàn tất kiểm tra.
  // Giữ đúng thứ tự `ids`; ném lỗi tiếng Việt nếu có id không hợp lệ.
  async resolveOwnReady(user: AuthUser, ids: string[]): Promise<MediaFile[]> {
    return this.resolveForPost(user, ids, { allowOthers: false });
  }

  // Bước 30 – media dùng trong một bài (nội dung, ảnh đại diện, tệp đính kèm). Được dùng: media READY do chính người
  // soạn tải lên, media đã có sẵn trong bài đang sửa (`inPost`), hoặc mọi media READY nếu `allowOthers` (mặc định: người
  // có post:approve, vốn đã thấy mọi file trong thư viện). Id lạ hoặc của người khác: báo lỗi, không âm thầm bỏ.
  async resolveForPost(
    user: AuthUser,
    ids: string[],
    opts: { inPost?: ReadonlySet<string>; allowOthers?: boolean } = {},
  ): Promise<MediaFile[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const rows = await this.prisma.media.findMany({
      // Bước 49: media tải riêng cho banner trang chủ không dùng trong bài (xoá banner sẽ làm hỏng bài).
      where: { id: { in: unique.map((id) => parseId(id)) }, status: 'READY', forSite: false },
    });
    const allowOthers = opts.allowOthers ?? can(user, 'post:approve');
    const usable = rows.filter(
      (r) => r.uploadedBy === BigInt(user.id) || allowOthers || (opts.inPost?.has(r.id.toString()) ?? false),
    );
    const bad = unique.filter((id) => !usable.some((r) => r.id.toString() === id));
    if (bad.length > 0) {
      throw new BadRequestException(
        `Có tệp không tồn tại, không phải của bạn hoặc chưa sẵn sàng (mã ${bad.slice(0, 5).join(', ')})`,
      );
    }
    return unique.map((id) => this.file(usable.find((r) => r.id.toString() === id)!));
  }

  // HTML dự phòng cho media gửi kèm mà nội dung chưa đặt vào chỗ nào (hành vi cũ: nối cuối bài): nhiều ảnh thành album,
  // một ảnh thành khối ảnh, video thành khối video. Dùng tham chiếu data-media-id; server dựng URL khi lưu bài.
  mediaHtml(items: MediaFile[]): string {
    const images = items.filter((m) => m.kind === 'IMAGE');
    const videos = items.filter((m) => m.kind === 'VIDEO');
    const img = (m: MediaFile) => `<img data-media-id="${m.id}" alt="">`;
    const parts: string[] = [];
    for (let i = 0; i < images.length; i += POST_GALLERY_MAX) {
      const chunk = images.slice(i, i + POST_GALLERY_MAX);
      parts.push(
        chunk.length === 1
          ? `<figure class="img ${POST_IMAGE_DEFAULT_LAYOUT}">${img(chunk[0])}</figure>`
          : `<figure class="gallery" data-layout="grid">${chunk.map(img).join('')}</figure>`,
      );
    }
    for (const v of videos) parts.push(`<figure class="video"><video data-media-id="${v.id}"></video></figure>`);
    return parts.join('');
  }

  // Người có post:approve thấy mọi file; người còn lại chỉ thấy file mình tải lên. Chỉ file đã hoàn tất.
  // Không lọc loại thì chỉ trả ảnh/video (tệp đính kèm chỉ hiện khi hỏi đúng kind=DOCUMENT).
  async list(user: AuthUser, kind?: MediaKind): Promise<MediaDto[]> {
    assertPermission(user, 'post:create');
    const items = await this.prisma.media.findMany({
      where: {
        status: 'READY',
        forSite: false,
        ...(kind ? OF_KIND[kind] : OF_KIND.VISUAL),
        ...(can(user, 'post:approve') ? {} : { uploadedBy: BigInt(user.id) }),
      },
      orderBy: { id: 'desc' },
      take: MAX_LIST,
    });
    return items.map((m) => toMediaDto(this.file(m)));
  }

  // Xoá bản ghi và object; từ chối nếu file đang được bài đã đăng/hẹn giờ dùng (báo rõ bài nào).
  async remove(user: AuthUser, id: string, meta: ActionMeta = {}): Promise<void> {
    assertPermission(user, 'post:create');
    const media = await this.ownedOrThrow(user, id);
    if (media.forSite) throw new ConflictException('Ảnh/video này tải lên cho banner trang chủ, chỉ xoá được ở trang Cấu hình');
    await this.removeUnused(user, media, meta);
  }

  // ── Bước 49: ảnh/video quản trị tải lên riêng cho banner trang chủ (người gọi kiểm quyền setting:manage trước) ──

  async listSite(): Promise<MediaFile[]> {
    const rows = await this.prisma.media.findMany({
      where: { status: 'READY', forSite: true, ...OF_KIND.VISUAL },
      orderBy: { id: 'desc' },
      take: MAX_LIST,
    });
    return rows.map((m) => this.file(m));
  }

  async removeSite(user: AuthUser, id: string, meta: ActionMeta = {}): Promise<void> {
    const media = await this.prisma.media.findFirst({ where: { id: parseId(id), forSite: true } });
    if (!media) throw new NotFoundException('Không tìm thấy file');
    await this.removeUnused(user, this.file(media), meta);
  }

  private async removeUnused(user: AuthUser, media: MediaFile, meta: ActionMeta): Promise<void> {
    const using = await this.prisma.post.findMany({
      where: {
        status: { in: [...PROTECTED_POST_STATUSES] },
        OR: [
          { thumbnailMediaId: media.id },
          { content: { contains: media.storageKey } },
          { attachments: { some: { mediaId: media.id } } },
        ],
      },
      select: { title: true },
      take: 5,
    });
    if (using.length > 0) {
      throw new ConflictException(
        `File đang được dùng trong bài đã đăng: ${using.map((p) => `"${p.title}"`).join(', ')}`,
      );
    }

    // Tệp đính kèm của một phiên bản bài là lịch sử: còn bài thì còn tệp.
    const kept = await this.prisma.postRevisionAttachment.findFirst({
      where: { mediaId: media.id },
      select: { revision: { select: { post: { select: { title: true } } } } },
    });
    if (kept) throw new ConflictException(`Tệp đang được lưu trong lịch sử sửa của bài "${kept.revision.post.title}"`);

    await this.storage.delete(media.storageKey);
    // Ảnh đại diện của phiên bản cũ trỏ tới ảnh này được bỏ trống theo (khoá ngoại SET NULL).
    await withHistoryPurge(this.prisma, (tx) => tx.media.delete({ where: { id: media.id } }));
    await this.record(user, 'media.delete', media, meta, { url: media.url, kind: media.kind });
  }

  // File để phục vụ công khai (driver local). Chỉ file đã hoàn tất kiểm tra; tên phải đúng định dạng khoá đã sinh.
  async resolveFile(name: string): Promise<{ root: string; name: string; mime: string; kind: MediaKind }> {
    if (!(this.storage instanceof LocalStorageService) || !STORAGE_KEY.test(name)) {
      throw new NotFoundException('Không tìm thấy file');
    }
    const media = await this.prisma.media.findFirst({
      where: { storageKey: name, status: 'READY' },
      select: { mimeType: true },
    });
    if (!media) throw new NotFoundException('Không tìm thấy file');
    return { root: this.storage.dir, name, mime: media.mimeType, kind: kindOfMime(media.mimeType) };
  }

  // Job định kỳ: xoá bản ghi chờ quá 1 giờ chưa hoàn tất cùng object mồ côi. Trả số bản ghi đã dọn.
  async cleanupStale(now = new Date()): Promise<number> {
    const rows = await this.prisma.media.findMany({
      where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - PENDING_TTL_MS) } },
      take: 200,
    });
    const found = rows.map((m) => this.file(m));
    // Bước 36: media còn được phiên bản bài tham chiếu (nội dung, ảnh đại diện, tệp đính kèm) coi là đang dùng.
    const used = await this.revisionsUsing(found);
    // Bước 54: ảnh thẻ và ảnh thật của bài mạng xã hội cũng là đang dùng.
    if (found.length > 0) {
      const ids = found.map((m) => m.id);
      const [cards, photos] = await Promise.all([
        this.prisma.socialPost.findMany({ where: { cardMediaId: { in: ids } }, select: { cardMediaId: true } }),
        this.prisma.socialPostMedia.findMany({ where: { mediaId: { in: ids } }, select: { mediaId: true } }),
      ]);
      for (const c of cards) if (c.cardMediaId) used.set(c.cardMediaId.toString(), []);
      for (const p of photos) used.set(p.mediaId.toString(), []);
    }
    const stale = found.filter((m) => !used.has(m.id.toString()));
    let cleaned = 0;
    for (const media of stale) {
      try {
        await this.discard(media);
        cleaned++;
        await this.audit.record({
          userId: null,
          channel: 'scheduler',
          action: 'media.cleanup',
          targetType: 'media',
          targetId: media.id.toString(),
          params: { kind: media.kind, size: media.size },
          ok: true,
        });
      } catch (err) {
        this.logger.error(`Không dọn được media ${media.id}: ${String(err)}`);
      }
    }
    return cleaned;
  }

  private assertSize(kind: MediaKind, size: number): void {
    const max = mediaMaxBytes(kind);
    if (size > max) {
      throw new PayloadTooLargeException(`${MEDIA_KIND_NAMES[kind]} vượt quá ${max / 1024 / 1024} MB`);
    }
  }

  // Người tạo hoặc người có post:approve; người khác nhận 404 như thể file không tồn tại.
  // Bước 50: kích thước ảnh từ phần đầu tệp; JPEG chưa thấy SOF thì đọc cả tệp (≤ 10 MB). Không đọc được → null.
  async imageSizeOf(key: string, size: number, head: Buffer): Promise<ImageSize | null> {
    const found = readImageSize(head);
    if (found || !isJpeg(head) || head.length >= size || size > IMAGE_SIZE_FULL_READ_MAX) return found;
    const full = await this.storage.readHead(key, size);
    return full ? readImageSize(full) : null;
  }

  private async ownedOrThrow(user: AuthUser, id: string): Promise<MediaFile> {
    const media = await this.prisma.media.findUnique({ where: { id: parseId(id) } });
    if (!media || (media.uploadedBy !== BigInt(user.id) && !can(user, 'post:approve'))) {
      throw new NotFoundException('Không tìm thấy file');
    }
    return this.file(media);
  }

  private file(row: Parameters<typeof toMediaFile>[1]): MediaFile {
    return toMediaFile(this.storage, row);
  }

  // Media nào đang được phiên bản bài (post_revisions) tham chiếu: id media → tiêu đề các bài.
  async revisionsUsing(items: Pick<MediaFile, 'id' | 'storageKey'>[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    for (const m of items) {
      const rows = await this.prisma.postRevision.findMany({
        where: {
          OR: [
            { content: { contains: `data-media-id="${m.id}"` } },
            { content: { contains: m.storageKey } },
            { thumbnailMediaId: m.id },
            { attachments: { some: { mediaId: m.id } } },
          ],
        },
        select: { post: { select: { title: true } } },
        distinct: ['postId'],
        take: 5,
      });
      if (rows.length) result.set(m.id.toString(), rows.map((r) => r.post.title));
    }
    return result;
  }

  private async discard(media: MediaFile): Promise<void> {
    await this.storage.delete(media.storageKey);
    await this.prisma.media.deleteMany({ where: { id: media.id } });
  }

  private record(
    user: AuthUser,
    action: string,
    media: MediaFile,
    meta: ActionMeta,
    params: Record<string, unknown>,
    ok = true,
  ) {
    return this.audit.record({
      userId: user.id,
      channel: meta.channel ?? 'web',
      action,
      targetType: 'media',
      targetId: media.id.toString(),
      params,
      ok,
      ip: meta.ip,
    });
  }
}

export function toMediaDto(media: MediaFile): MediaDto {
  return {
    id: media.id.toString(),
    url: media.url,
    kind: media.kind,
    mimeType: media.mimeType,
    size: media.size,
    uploadedBy: media.uploadedBy.toString(),
    width: media.width,
    height: media.height,
  };
}

