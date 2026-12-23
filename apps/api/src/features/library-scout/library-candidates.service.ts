import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  CANDIDATE_EXPIRE_DAYS,
  CANDIDATE_STATUSES,
  type CandidatePointDto,
  type CandidatePreviewDto,
  type CandidateStatus,
  type LibraryCandidateDto,
  type LibraryCandidateListDto,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { LocalPrivateStorageService } from '../../infrastructure/storage/local-private-storage.service.js';
import { contentDisposition, PrivateStorageService } from '../../infrastructure/storage/private-storage.service.js';
import { ATTACHMENT_KEY, PRIVATE_KEY } from '../../infrastructure/storage/private-types.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { LibraryHideService } from '../library/library-hide.service.js';
import { LibraryItemsService } from '../library/library-items.service.js';
import { MediaService } from '../media/media.service.js';
import { NotificationsService, vnDayMark } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { ApproveInput, CandidatesQuery, PreviewInput, RejectInput } from './dto/library-scout.dto.js';
import { GRADE_LEVEL, levelOf } from '../academic/grade.js';
import { gradeLevelsOf } from '../library/library-mappers.js';
import { PrivateFilesService } from '../private-files/private-files.service.js';

const INCLUDE = {
  source: { select: { name: true, domain: true } },
  subject: { select: { name: true } },
  reviewer: { select: { fullName: true } },
  libraryItem: { select: { slug: true, file: { select: { size: true } } } },
  grade: GRADE_LEVEL,
  grades: { select: { grade: GRADE_LEVEL } },
  points: { orderBy: { seq: 'asc' } },
  file: true,
  coverFile: true,
  answerFile: true,
  // Bước 45: lượt bấm tay → nhãn "Theo yêu cầu của …: <ghi chú>" (chỉ người có library:manage thấy).
  run: { select: { trigger: true, note: true, requester: { select: { fullName: true } } } },
} satisfies Prisma.LibraryCandidateInclude;
type Row = Prisma.LibraryCandidateGetPayload<{ include: typeof INCLUDE }>;

const KIND_OF_MIME: Record<string, 'PDF' | 'AUDIO' | 'VIDEO'> = {
  'application/pdf': 'PDF',
  'audio/mpeg': 'AUDIO',
  'video/mp4': 'VIDEO',
  'video/webm': 'VIDEO',
};

const manageCheck = (user: AuthUser) => assertPermission(user, 'library:manage');

// Bước 44 – duyệt đề xuất của trợ lý tìm tài liệu: CHỈ thủ thư và BGH (library:manage), assertPermission TRƯỚC khi đọc bản
// ghi. Chưa duyệt thì đề xuất không bao giờ hiện trong thư viện và không có ảnh công khai. Duyệt = tạo tài liệu qua đúng
// LibraryItemsService (zod, nguồn + giấy phép bắt buộc), PENDING → APPROVED có điều kiện nên bấm hai lần chỉ một tài liệu.
@Injectable()
export class LibraryCandidatesService {
  private readonly logger = new Logger(LibraryCandidatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: PrivateStorageService,
    private readonly items: LibraryItemsService,
    private readonly media: MediaService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly hide: LibraryHideService,
    private readonly settings: SettingsService,
    private readonly privateFiles: PrivateFilesService,
  ) {}

  async list(user: AuthUser, query: CandidatesQuery): Promise<LibraryCandidateListDto> {
    manageCheck(user);
    const [rows, groups, enabled] = await Promise.all([
      this.prisma.libraryCandidate.findMany({
        where: { status: query.status },
        include: INCLUDE,
        orderBy: query.status === 'PENDING' ? [{ createdAt: 'asc' }] : [{ updatedAt: 'desc' }],
        take: 200,
      }),
      this.prisma.libraryCandidate.groupBy({ by: ['status'], _count: { _all: true } }),
      this.settings.effective('library.scout_enabled'),
    ]);
    const counts = Object.fromEntries(CANDIDATE_STATUSES.map((s) => [s, groups.find((g) => g.status === s)?._count._all ?? 0])) as Record<CandidateStatus, number>;
    return { items: rows.map(toDto), counts, scoutEnabled: enabled === 'true' };
  }

  async get(user: AuthUser, id: string): Promise<LibraryCandidateDto> {
    manageCheck(user);
    return toDto(await this.find(id));
  }

  // URL ký sẵn 5 phút để xem trước tệp, ảnh bìa dự kiến hoặc đáp án (kho riêng tư). Không ghi vào log hay audit.
  async preview(user: AuthUser, id: string, input: PreviewInput): Promise<CandidatePreviewDto> {
    manageCheck(user);
    const row = await this.find(id);
    // Đề xuất đã xử lý thì tệp thật không còn thuộc về nó (đã sang tài liệu hoặc đã xoá).
    const target = row.status !== 'PENDING' ? null : input.part === 'file' ? row.file : input.part === 'cover' ? row.coverFile : row.answerFile;
    if (!target) throw new NotFoundException('Đề xuất này không có phần đó để xem');
    const signed = await this.files.presignGet({
      id: row.id.toString(),
      key: target.key,
      mimeType: target.mimeType,
      download: false,
      filename: `de-xuat-${row.id}`,
      route: 'candidate',
    });
    return { url: signed.url, expiresAt: signed.expiresAt.toISOString(), mimeType: target.mimeType };
  }

  async approve(user: AuthUser, id: string, input: ApproveInput, ip?: string): Promise<LibraryCandidateDto> {
    manageCheck(user);
    const row = await this.find(id);
    if (row.status !== 'PENDING') throw new ConflictException('Đề xuất này đã được xử lý');
    if (row.level === 'FILE' && (!row.file || !KIND_OF_MIME[row.file.mimeType])) throw new BadRequestException('Đề xuất thiếu tệp');
    // Chuyển trạng thái có điều kiện TRƯỚC khi tạo tài liệu: bấm hai lần / hai người cùng duyệt chỉ một lần qua.
    const claimed = await this.prisma.libraryCandidate.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: { status: 'APPROVED', reviewedBy: BigInt(user.id), reviewedAt: new Date() },
    });
    if (claimed.count !== 1) throw new ConflictException('Đề xuất vừa được người khác xử lý');

    let coverMediaId: bigint | null = null;
    try {
      // Ảnh bìa dựng từ trang đầu: CHỈ lúc duyệt mới đưa sang kho công khai (qua luồng media).
      if (row.coverFile) {
        // Dung lượng hỏi thẳng kho: dòng chuyển từ dữ liệu cũ không biết dung lượng thật của ảnh bìa.
        const head = await this.files.head(row.coverFile.key);
        const buffer = head ? await this.files.readHead(row.coverFile.key, head.size) : null;
        if (buffer) coverMediaId = BigInt((await this.media.createFromBuffer(user, buffer, { ip }, manageCheck)).id);
      }
      const kind = row.level === 'LINK' ? 'LINK' : KIND_OF_MIME[row.file!.mimeType];
      const description = input.description ?? describePoints(row.points, row);
      const item = await this.items.createFromCandidate(
        user,
        {
          title: input.title,
          author: input.author,
          publisher: input.publisher,
          publishYear: input.publishYear ?? null,
          description,
          kind,
          categoryId: input.categoryId,
          subjectId: input.subjectId ?? null,
          gradeLevel: input.gradeLevel ?? null,
          source: 'PUBLIC_RELEASE',
          license: input.license ?? row.license,
          allowDownload: kind === 'LINK' ? false : input.allowDownload,
          audience: input.audience,
          gradeLevels: input.gradeLevels,
          classIds: input.classIds,
          externalUrl: kind === 'LINK' ? row.pageUrl : null,
        },
        {
          fileId: row.fileId,
          coverMediaId,
          scoutSourceId: row.sourceId,
          sourceUrl: row.sourceUrl,
          sourcePageUrl: row.pageUrl,
          sourceSha256: row.file?.sha256 ?? null,
          sourceCheckedAt: row.fetchedAt,
        },
        ip,
      );
      // Đáp án chính thức đi kèm: thêm một tài liệu PDF riêng, cùng đối tượng xem.
      if (row.answerKey === 'OFFICIAL' && row.answerFile && row.answerUrl) {
        await this.items.createFromCandidate(
          user,
          {
            title: `Đáp án: ${input.title}`.slice(0, 200),
            author: input.author,
            publisher: input.publisher,
            publishYear: input.publishYear ?? null,
            description: `Đáp án chính thức đi kèm "${input.title}".`,
            kind: 'PDF',
            categoryId: input.categoryId,
            subjectId: input.subjectId ?? null,
            gradeLevel: input.gradeLevel ?? null,
            source: 'PUBLIC_RELEASE',
            license: input.license ?? row.license,
            allowDownload: input.allowDownload,
            audience: input.audience,
            gradeLevels: input.gradeLevels,
            classIds: input.classIds,
            externalUrl: null,
          },
          {
            fileId: row.answerFileId,
            coverMediaId: null,
            scoutSourceId: row.sourceId,
            sourceUrl: row.answerUrl,
            sourcePageUrl: row.pageUrl,
            sourceSha256: row.answerFile.sha256,
            sourceCheckedAt: row.fetchedAt,
          },
          ip,
        );
      }
      // Tệp và đáp án đã thuộc tài liệu: đề xuất nhả ra (đáp án chính thức vẫn nhận biết được qua answer_url), bỏ ảnh bìa dự kiến.
      const moved = [row.fileId, row.answerFileId].filter((f) => f !== null);
      await this.prisma.$transaction([
        this.prisma.libraryCandidate.update({
          where: { id: row.id },
          data: { libraryItemId: item.id, fileId: null, coverFileId: null, answerFileId: null, answerKey: 'NONE' },
        }),
        this.prisma.privateFile.updateMany({ where: { id: { in: moved } }, data: { purpose: 'LIBRARY' } }),
      ]);
      if (row.coverFileId) await this.privateFiles.purge([row.coverFileId]);
    } catch (err) {
      // Tạo tài liệu lỗi (vd. danh mục không còn): trả đề xuất về hàng chờ.
      await this.prisma.libraryCandidate.updateMany({ where: { id: row.id, status: 'APPROVED', libraryItemId: null }, data: { status: 'PENDING', reviewedBy: null, reviewedAt: null } });
      throw err;
    }
    await this.record(user, 'library.candidate_approve', row, ip);
    return toDto(await this.find(id));
  }

  async reject(user: AuthUser, id: string, input: RejectInput, ip?: string): Promise<LibraryCandidateDto> {
    manageCheck(user);
    const row = await this.find(id);
    const { count } = await this.prisma.libraryCandidate.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: { status: 'REJECTED', rejectReason: input.reason, reviewedBy: BigInt(user.id), reviewedAt: new Date() },
    });
    if (count !== 1) throw new ConflictException('Đề xuất này đã được xử lý');
    await this.purgeFiles(row);
    await this.record(user, 'library.candidate_reject', row, ip);
    return toDto(await this.find(id));
  }

  // Đề xuất chờ quá 14 ngày → EXPIRED, xoá tệp riêng tư (job dọn hằng ngày của trợ lý thư viện).
  async expireStale(now = new Date()): Promise<number> {
    const rows = await this.prisma.libraryCandidate.findMany({
      where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - CANDIDATE_EXPIRE_DAYS * 24 * 3600 * 1000) } },
      include: INCLUDE,
      take: 500,
    });
    let expired = 0;
    for (const row of rows) {
      const { count } = await this.prisma.libraryCandidate.updateMany({
        where: { id: row.id, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      if (count !== 1) continue;
      expired++;
      await this.purgeFiles(row);
      await this.audit.record({
        userId: null,
        channel: 'scheduler',
        action: 'library.candidate_expire',
        targetType: 'library_candidate',
        targetId: row.id.toString(),
        params: { domain: row.source.domain, type: row.type },
        ok: true,
      });
    }
    return expired;
  }

  // Báo người có library:manage: một tin/ngày (web + email loại library_candidates). Bước 45: người bấm "Yêu cầu đề xuất
  // thêm" (`exclude`) đã nhận thông báo riêng của lượt nên không nhận thêm tin chung.
  async notifyNew(count: number, exclude: bigint | null = null, now = new Date()): Promise<void> {
    if (count <= 0) return;
    try {
      const managers = (await this.hide.managers()).filter((id) => id !== exclude);
      const day = vnDayMark(now);
      await this.notifications.notify(
        managers.map((userId) => ({
          userId,
          title: 'Có đề xuất tài liệu mới từ trợ lý thư viện',
          body: `Trợ lý thư viện vừa đề xuất ${count} tài liệu. Mở "Đề xuất từ trợ lý" để kiểm tra nguồn, giấy phép rồi duyệt hoặc từ chối.`,
        })),
        'web',
        { category: 'library_candidates', ref: { type: 'library_scout', id: day.replaceAll('-', '') }, mark: day },
      );
    } catch (err) {
      this.logger.error(`Không báo được người duyệt về đề xuất mới: ${describeError(err)}`);
    }
  }

  // Driver local: tệp xem trước của đề xuất (token `get` hết hạn ngắn, cấp sau khi kiểm library:manage). Token của tài liệu
  // thư viện hay tệp nghiệp vụ không đọc được tệp ở đây (khác route, kiểm id + khoá còn thuộc đề xuất).
  async resolveLocalFile(id: string, token: string) {
    if (!(this.files instanceof LocalPrivateStorageService)) throw new NotFoundException('Không tìm thấy file');
    const claims = this.files.verifyToken(token, 'get', PRIVATE_KEY) ?? this.files.verifyToken(token, 'get', ATTACHMENT_KEY);
    if (!claims || claims.id !== id) throw new ForbiddenException('Liên kết đọc không hợp lệ hoặc đã hết hạn');
    const exists = await this.prisma.libraryCandidate.count({
      where: { id: parseId(id), status: 'PENDING', OR: [{ file: { key: claims.key } }, { coverFile: { key: claims.key } }, { answerFile: { key: claims.key } }] },
    });
    if (!exists) throw new NotFoundException('Không tìm thấy file');
    return { root: this.files.dir, name: claims.key, mime: claims.mimeType, disposition: contentDisposition(false, claims.filename ?? 'de-xuat') };
  }

  canManage(user: AuthUser): boolean {
    return can(user, 'library:manage');
  }

  private async find(id: string): Promise<Row> {
    const row = await this.prisma.libraryCandidate.findUnique({ where: { id: parseId(id) }, include: INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy đề xuất');
    return row;
  }

  // Bị từ chối hoặc hết hạn: xoá tệp thật trong kho, giữ dòng ghi băm SHA-256 của tệp để không đề xuất lại đúng tệp đó
  // (dòng này được dọn cùng đề xuất). Ảnh bìa dự kiến thì bỏ hẳn.
  private async purgeFiles(row: Row): Promise<void> {
    for (const file of [row.file, row.answerFile]) if (file) await this.files.delete(file.key).catch(() => undefined);
    if (row.coverFileId) await this.privateFiles.purge([row.coverFileId]);
  }

  private record(user: AuthUser, action: string, row: Row, ip?: string) {
    return this.audit.record({
      userId: user.id,
      channel: 'web',
      action,
      targetType: 'library_candidate',
      targetId: row.id.toString(),
      params: { domain: row.source.domain, type: row.type },
      ok: true,
      ip,
    });
  }
}

// Mô tả mặc định khi người duyệt không sửa: các ý (kèm trang) + trạng thái đáp án của đề thi.
function describePoints(points: Pick<CandidatePointDto, 'text' | 'page'>[], row: { type: string; answerKey: string }): string {
  const lines = points.map((p) => `• ${p.text}${p.page ? ` (trang ${p.page})` : ''}`);
  if (row.type === 'EXAM') lines.push(row.answerKey === 'OFFICIAL' ? '• Có đáp án chính thức đi kèm (tài liệu riêng).' : '• Chưa có đáp án chính thức.');
  return lines.join('\n').slice(0, 5000);
}

function toDto(row: Row): LibraryCandidateDto {
  const pending = row.status === 'PENDING';
  const size = row.file?.size ?? row.libraryItem?.file?.size;
  return {
    id: row.id.toString(),
    status: row.status,
    level: row.level,
    sourceUrl: row.sourceUrl,
    pageUrl: row.pageUrl,
    sourceName: row.source.name,
    sourceDomain: row.source.domain,
    fetchedAt: row.fetchedAt.toISOString(),
    title: row.title,
    author: row.author,
    publisher: row.publisher,
    publishYear: row.publishYear,
    type: row.type,
    subjectId: row.subjectId?.toString() ?? null,
    subjectName: row.subject?.name ?? null,
    gradeLevel: levelOf(row),
    audience: row.audience,
    gradeLevels: gradeLevelsOf(row),
    license: row.license,
    points: row.points.map((p) => ({ text: p.text, page: p.page, quote: p.quote ?? '' })),
    ageScore: row.ageScore,
    ageReason: row.ageReason,
    examName: row.examName,
    examYear: row.examYear,
    answerKey: row.answerUrl ? 'OFFICIAL' : row.answerKey,
    hasFile: pending && !!row.file,
    fileSize: size === undefined ? null : Number(size),
    pages: row.pages,
    scanned: row.scanned,
    hasCover: pending && !!row.coverFile,
    hasAnswerFile: pending && !!row.answerFile,
    rejectReason: row.rejectReason,
    reviewedByName: row.reviewer?.fullName ?? null,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    libraryItemId: row.libraryItemId?.toString() ?? null,
    libraryItemSlug: row.libraryItem?.slug ?? null,
    droppedPoints: row.droppedPoints,
    request: row.run?.trigger === 'MANUAL' ? { byName: row.run.requester?.fullName ?? null, note: row.run.note } : null,
    createdAt: row.createdAt.toISOString(),
  };
}
