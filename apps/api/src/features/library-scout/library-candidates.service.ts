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

const INCLUDE = {
  source: { select: { name: true, domain: true } },
  subject: { select: { name: true } },
  reviewer: { select: { fullName: true } },
  libraryItem: { select: { slug: true } },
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
    const target =
      input.part === 'file'
        ? { key: row.fileKey, mime: row.fileMime }
        : input.part === 'cover'
          ? { key: row.coverKey, mime: 'image/jpeg' }
          : { key: row.answerFileKey, mime: 'application/pdf' };
    if (!target.key || !target.mime) throw new NotFoundException('Đề xuất này không có phần đó để xem');
    const signed = await this.files.presignGet({
      id: row.id.toString(),
      key: target.key,
      mimeType: target.mime,
      download: false,
      filename: `de-xuat-${row.id}`,
      route: 'candidate',
    });
    return { url: signed.url, expiresAt: signed.expiresAt.toISOString(), mimeType: target.mime };
  }

  async approve(user: AuthUser, id: string, input: ApproveInput, ip?: string): Promise<LibraryCandidateDto> {
    manageCheck(user);
    const row = await this.find(id);
    if (row.status !== 'PENDING') throw new ConflictException('Đề xuất này đã được xử lý');
    if (row.level === 'FILE' && (!row.fileKey || !row.fileMime || !KIND_OF_MIME[row.fileMime])) throw new BadRequestException('Đề xuất thiếu tệp');
    // Chuyển trạng thái có điều kiện TRƯỚC khi tạo tài liệu: bấm hai lần / hai người cùng duyệt chỉ một lần qua.
    const claimed = await this.prisma.libraryCandidate.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: { status: 'APPROVED', reviewedBy: BigInt(user.id), reviewedAt: new Date() },
    });
    if (claimed.count !== 1) throw new ConflictException('Đề xuất vừa được người khác xử lý');

    let coverMediaUrl: string | null = null;
    try {
      // Ảnh bìa dựng từ trang đầu: CHỈ lúc duyệt mới đưa sang kho công khai (qua luồng media).
      if (row.coverKey) {
        const head = await this.files.head(row.coverKey);
        const buffer = head ? await this.files.readHead(row.coverKey, head.size) : null;
        if (buffer) coverMediaUrl = (await this.media.createFromBuffer(user, buffer, { ip }, manageCheck)).url;
      }
      const kind = row.level === 'LINK' ? 'LINK' : KIND_OF_MIME[row.fileMime!];
      const description = input.description ?? describePoints(row.points as unknown as CandidatePointDto[], row);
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
          fileKey: row.fileKey,
          fileMime: row.fileMime,
          fileSize: row.fileSize,
          coverUrl: coverMediaUrl,
          scoutSourceId: row.sourceId,
          scoutType: row.type,
          sourceUrl: row.sourceUrl,
          sourcePageUrl: row.pageUrl,
          sourceSha256: row.sha256,
          sourceCheckedAt: row.fetchedAt,
        },
        ip,
      );
      // Đáp án chính thức đi kèm: thêm một tài liệu PDF riêng, cùng đối tượng xem.
      if (row.answerKey === 'OFFICIAL' && row.answerFileKey && row.answerUrl) {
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
            fileKey: row.answerFileKey,
            fileMime: 'application/pdf',
            fileSize: (await this.files.head(row.answerFileKey))?.size ?? null,
            coverUrl: null,
            scoutSourceId: row.sourceId,
            scoutType: row.type,
            sourceUrl: row.answerUrl,
            sourcePageUrl: row.pageUrl,
            sourceSha256: row.answerSha256,
            sourceCheckedAt: row.fetchedAt,
          },
          ip,
        );
      }
      // Tệp đã thuộc tài liệu: đề xuất không còn giữ khoá (dọn đề xuất cũ không xoá nhầm tệp của tài liệu).
      if (row.coverKey) await this.files.delete(row.coverKey).catch(() => undefined);
      await this.prisma.libraryCandidate.update({
        where: { id: row.id },
        data: { libraryItemId: item.id, fileKey: null, coverKey: null, answerFileKey: null },
      });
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
      data: { status: 'REJECTED', rejectReason: input.reason, reviewedBy: BigInt(user.id), reviewedAt: new Date(), fileKey: null, coverKey: null, answerFileKey: null },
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
        data: { status: 'EXPIRED', fileKey: null, coverKey: null, answerFileKey: null },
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
      where: { id: parseId(id), OR: [{ fileKey: claims.key }, { coverKey: claims.key }, { answerFileKey: claims.key }] },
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

  private async purgeFiles(row: { fileKey: string | null; coverKey: string | null; answerFileKey: string | null }): Promise<void> {
    for (const key of [row.fileKey, row.coverKey, row.answerFileKey]) if (key) await this.files.delete(key).catch(() => undefined);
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
function describePoints(points: CandidatePointDto[], row: { type: string; answerKey: string }): string {
  const lines = points.map((p) => `• ${p.text}${p.page ? ` (trang ${p.page})` : ''}`);
  if (row.type === 'EXAM') lines.push(row.answerKey === 'OFFICIAL' ? '• Có đáp án chính thức đi kèm (tài liệu riêng).' : '• Chưa có đáp án chính thức.');
  return lines.join('\n').slice(0, 5000);
}

function toDto(row: Row): LibraryCandidateDto {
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
    gradeLevel: row.gradeLevel,
    audience: row.audience,
    gradeLevels: row.gradeLevels,
    license: row.license,
    points: (row.points as unknown as CandidatePointDto[]) ?? [],
    ageScore: row.ageScore,
    ageReason: row.ageReason,
    examName: row.examName,
    examYear: row.examYear,
    answerKey: row.answerKey,
    hasFile: !!row.fileKey,
    fileSize: row.fileSize,
    pages: row.pages,
    scanned: row.scanned,
    hasCover: !!row.coverKey,
    hasAnswerFile: !!row.answerFileKey,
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
