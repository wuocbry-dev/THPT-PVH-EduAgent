import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CANDIDATE_TYPE_NAMES,
  LIBRARY_KIND_NAMES,
  normalizeSearch,
  type CandidateType,
  type LibraryStoreLevel,
} from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { DocumentTextError, readPdfPages } from '../../common/utils/document-text.js';
import { renderPdfCover } from '../../common/utils/pdf-cover.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { PrivateStorageService } from '../../infrastructure/storage/private-storage.service.js';
import { newPrivateKey } from '../../infrastructure/storage/private-types.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { LibraryHideService } from '../library/library-hide.service.js';
import { INDEX_LIMITS } from '../library/library-index.service.js';
import { vnDayMark } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { LibrarySourcesService } from './library-sources.service.js';
import { SafeFetchError } from './safe-fetch.js';
import {
  answerKeyFor,
  diversityProblem,
  effectiveLevel,
  enoughCitations,
  newDiversity,
  newFetchCounter,
  recordDiversity,
  requestMismatch,
  scoutDailyMax,
  scoutManualMax,
  supersededConfirmed,
  verifyCitations,
  type CitationInput,
  type DiversityCandidate,
  type DiversityState,
  type FetchCounter,
  type ScoutFilters,
} from './scout-rules.js';
import { ScoutFetchService, SourceTally, type PageCache, type SourceFile } from './scout-fetch.service.js';
import { gradeIdOf, gradeIdsOf } from '../academic/grade.js';
import { itemIdsWithPhrase } from '../library/library-search.js';

const DAY_SEC = 26 * 60 * 60;
// Đọc chữ PDF của đề xuất: như chỉ mục thư viện nhưng ít trang hơn (đủ để kiểm trích dẫn).
const PROPOSE_PDF_LIMITS = { ...INDEX_LIMITS, maxPages: 300, maxChars: 1_000_000 };
// Mỗi văn bản chỉ đạo được đưa cho scout đọc lại một lần trong khoảng này (nhớ bằng bộ đếm Redis).
const GUIDANCE_RECHECK_SEC = 30 * 24 * 60 * 60;
// Điểm phù hợp lứa tuổi thấp hơn ngần này thì không nhận đề xuất.
export const AGE_SCORE_MIN = 60;
const COVER_KEY = () => `att-${randomUUID()}.jpg`;

export interface ProposeInput {
  level: LibraryStoreLevel;
  pageUrl: string;
  fileUrl?: string | null;
  answerUrl?: string | null;
  title: string;
  author?: string | null;
  publisher?: string | null;
  publishYear?: number | null;
  type: CandidateType;
  subject?: string | null;
  gradeLevel?: number | null;
  audience: 'ALL' | 'GRADE' | 'TEACHERS_ONLY';
  gradeLevels?: number[];
  license: string;
  points: CitationInput[];
  ageScore: number;
  ageReason: string;
  examName?: string | null;
  examYear?: number | null;
}

// Trạng thái của MỘT lượt tìm (bước 45): lượt tự động dùng trần `library-scout-day`, lượt bấm tay dùng trần riêng
// `library-scout-manual-day`; định hướng cứng; đếm đa dạng nguồn; sức khoẻ nguồn (ghi cuối lượt).
export interface ScoutRun {
  runId: bigint | null;
  trigger: 'AUTO' | 'MANUAL';
  limit: number;
  filters: ScoutFilters | null;
  proposed: number;
  discarded: number;
  rejectedByRules: number;
  diversity: DiversityState;
  health: SourceTally;
  // Bước 46: trang đã tải trong lượt (toàn văn, để đọc tiếp và kiểm trích dẫn không tải lại) và số trang AI đã đọc.
  pages: PageCache;
  fetches: FetchCounter;
}

export function newScoutRun(init: { runId?: bigint | null; trigger?: 'AUTO' | 'MANUAL'; limit?: number; filters?: ScoutFilters | null } = {}): ScoutRun {
  return {
    runId: init.runId ?? null,
    trigger: init.trigger ?? 'AUTO',
    limit: init.limit ?? 5,
    filters: init.filters ?? null,
    proposed: 0,
    discarded: 0,
    rejectedByRules: 0,
    diversity: newDiversity(),
    health: new SourceTally(),
    pages: new Map(),
    fetches: newFetchCounter(),
  };
}

// Bộ đếm số đề xuất mỗi ngày (giờ VN): tự động và theo yêu cầu tách riêng.
export const SCOUT_DAY_COUNTER = { AUTO: 'library-scout-day', MANUAL: 'library-scout-manual-day' } as const;

export type ProposeResult =
  | { ok: true; status: 'PENDING'; candidateId: string; level: LibraryStoreLevel; answerKey: string; validPoints: number; remainingToday: number }
  | { ok: false; status: 'DISCARDED' | 'REFUSED' | 'DUPLICATE' | 'LIMIT' | 'RULE'; reason: string; remainingToday: number };

// Bước 44 – phần "ghi" của trợ lý tìm tài liệu (tool propose_candidate, report_superseded) và phần đọc số lượng (gaps, trùng).
// AI chỉ gửi mô tả; CODE quyết định mọi thứ: nguồn và mức lưu, tải + nhận dạng + băm tệp, chống trùng, kiểm trích dẫn,
// trạng thái đáp án, trần 5 đề xuất/ngày. Không có dữ liệu người dùng nào trong kết quả trả về cho AI.
@Injectable()
export class ScoutProposalsService {
  private readonly logger = new Logger(ScoutProposalsService.name);
  private readonly envMax: number;
  private readonly envManualMax: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly fetcher: ScoutFetchService,
    private readonly files: PrivateStorageService,
    private readonly limits: RateLimitService,
    private readonly settings: SettingsService,
    private readonly audit: AuditLogService,
    private readonly hide: LibraryHideService,
    private readonly sources: LibrarySourcesService,
    config: ConfigService<Env, true>,
  ) {
    this.envMax = config.get('LIBRARY_SCOUT_MAX_PER_DAY', { infer: true });
    this.envManualMax = config.get('LIBRARY_SCOUT_MANUAL_MAX_PER_DAY', { infer: true });
  }

  // Trần mỗi ngày: lượt tự động (library.scout_daily_max ≤ env ≤ 10) và theo yêu cầu (library.scout_manual_daily_max ≤ env).
  async dailyLimit(trigger: 'AUTO' | 'MANUAL' = 'AUTO'): Promise<number> {
    if (trigger === 'MANUAL') return scoutManualMax(Number(await this.settings.effective('library.scout_manual_daily_max')), this.envManualMax);
    return scoutDailyMax(Number(await this.settings.effective('library.scout_daily_max')), this.envMax);
  }

  // Số đề xuất (không tính bị bỏ) đã tạo hôm nay theo giờ Việt Nam.
  async todayCount(trigger: 'AUTO' | 'MANUAL' = 'AUTO', now = new Date()): Promise<number> {
    return (await this.limits.peek(SCOUT_DAY_COUNTER[trigger], vnDayMark(now))).count;
  }

  async remaining(trigger: 'AUTO' | 'MANUAL' = 'AUTO'): Promise<number> {
    return Math.max(0, (await this.dailyLimit(trigger)) - (await this.todayCount(trigger)));
  }

  // ── list_library_gaps ──
  async gaps() {
    const [subjects, grades, counts, pending, rejected, guidance, sourceStats] = await Promise.all([
      this.prisma.subject.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.grade.findMany({ select: { id: true, level: true } }),
      this.prisma.libraryItem.groupBy({ by: ['subjectId', 'gradeId', 'kind'], where: { status: 'PUBLISHED' }, _count: { _all: true } }),
      this.prisma.libraryCandidate.groupBy({ by: ['subjectId'], where: { status: 'PENDING' }, _count: { _all: true } }),
      this.prisma.libraryCandidate.findMany({
        where: { status: 'REJECTED', reviewedAt: { gte: new Date(Date.now() - 90 * 24 * 3600 * 1000) } },
        select: { title: true, rejectReason: true, type: true, source: { select: { domain: true } } },
        orderBy: { reviewedAt: 'desc' },
        take: 30,
      }),
      this.guidanceToRecheck(),
      this.sources.scoutStats(),
    ]);
    const level = new Map<bigint | null, number>(grades.map((g) => [g.id, g.level]));
    const name = new Map(subjects.map((s) => [s.id.toString(), s.name]));
    return {
      published: counts.map((c) => ({
        subject: c.subjectId ? (name.get(c.subjectId.toString()) ?? null) : null,
        gradeLevel: level.get(c.gradeId) ?? null,
        kind: LIBRARY_KIND_NAMES[c.kind],
        count: c._count._all,
      })),
      subjects: subjects.map((s) => s.name),
      pendingBySubject: pending.map((p) => ({ subject: p.subjectId ? (name.get(p.subjectId.toString()) ?? null) : null, count: p._count._all })),
      recentlyRejected: rejected.map((r) => ({
        title: r.title,
        domain: r.source.domain,
        type: CANDIDATE_TYPE_NAMES[r.type],
        reason: (r.rejectReason ?? '').slice(0, 200),
      })),
      guidanceToRecheck: guidance,
      // Bước 45: xoay vòng nguồn – ưu tiên nguồn ít đề xuất 30 ngày và đang đọc được (status OK hoặc UNUSED).
      sourceStats,
    };
  }

  // Văn bản chỉ đạo do trợ lý tìm đã đăng, chưa đọc lại trong 30 ngày: mỗi lượt đưa tối đa 3 văn bản cho scout đọc lại trang
  // nguồn (đánh dấu đã đưa để mỗi văn bản chỉ được đọc lại một lần mỗi tháng).
  private async guidanceToRecheck() {
    const rows = await this.prisma.libraryItem.findMany({
      where: {
        status: 'PUBLISHED',
        origin: 'AI_SCOUT',
        candidate: { type: 'GUIDANCE' },
        sourcePageUrl: { not: null },
      },
      select: { id: true, title: true, sourcePageUrl: true },
      orderBy: { publishedAt: 'asc' },
    });
    const due: typeof rows = [];
    for (const row of rows) {
      if (due.length === 3) break;
      const { count } = await this.limits.increment('library-guidance', row.id.toString(), GUIDANCE_RECHECK_SEC);
      if (count === 1) due.push(row);
    }
    return due.map((r) => ({ itemId: r.id.toString(), title: r.title, pageUrl: r.sourcePageUrl }));
  }

  // ── check_duplicate ──
  async duplicate(query: { url?: string | null; title?: string | null }) {
    const url = query.url?.trim() || null;
    const title = query.title?.trim() || null;
    const sameTitle = title ? await itemIdsWithPhrase(this.prisma, title) : [];
    const [candidates, items] = await Promise.all([
      this.prisma.libraryCandidate.findMany({
        where: {
          OR: [
            ...(url ? [{ sourceUrl: url }, { pageUrl: url }] : []),
            ...(title ? [{ title: { equals: title, mode: 'insensitive' as const } }] : []),
          ],
        },
        select: { status: true, title: true },
        take: 5,
      }),
      this.prisma.libraryItem.findMany({
        where: {
          OR: [
            ...(url ? [{ sourceUrl: url }, { sourcePageUrl: url }, { externalUrl: url }] : []),
            { id: { in: sameTitle } },
          ],
        },
        select: { title: true, status: true },
        take: 5,
      }),
    ]);
    return {
      duplicate: candidates.some((c) => c.status !== 'DISCARDED') || items.length > 0,
      candidates: candidates.map((c) => ({ title: c.title, status: c.status })),
      libraryItems: items.map((i) => ({ title: i.title, status: i.status })),
    };
  }

  // ── propose_candidate ──
  async propose(input: ProposeInput, run: ScoutRun): Promise<ProposeResult> {
    const remainingToday = async () => Math.max(0, Math.min(run.limit - run.proposed, await this.remaining(run.trigger)));
    const limitText = run.trigger === 'MANUAL' ? 'Đã đủ số đề xuất theo yêu cầu của lượt này. Dừng lượt tìm.' : 'Đã đủ số đề xuất của hôm nay. Dừng lượt tìm.';
    if ((await remainingToday()) <= 0) return { ok: false, status: 'LIMIT', reason: limitText, remainingToday: 0 };
    const refuse = async (reason: string): Promise<ProposeResult> => ({ ok: false, status: 'REFUSED', reason, remainingToday: await remainingToday() });
    // Bước 45: luật định hướng/đa dạng nguồn – từ chối TRƯỚC khi tải, không ghi gì, đếm vào rejected_by_rules.
    const rule = async (reason: string): Promise<ProposeResult> => {
      run.rejectedByRules++;
      return { ok: false, status: 'RULE', reason, remainingToday: await remainingToday() };
    };

    if (input.ageScore < AGE_SCORE_MIN) return refuse('Điểm phù hợp lứa tuổi thấp – không đề xuất tài liệu này.');
    const page = await this.fetcher.check(input.pageUrl);
    if (!page.ok) return refuse(`Trang nguồn: ${page.reason}`);
    const pageUrl = page.url.toString();
    const source = page.source;
    const subject = await this.subject(input.subject);
    const gradeLevels = input.audience === 'GRADE' ? [...new Set(input.gradeLevels ?? [])].filter((g) => g >= 10 && g <= 12) : [];
    const mismatch = requestMismatch(run.filters, {
      type: input.type,
      subjectId: subject?.id.toString() ?? null,
      gradeLevel: input.gradeLevel ?? null,
      gradeLevels,
    });
    if (mismatch) return rule(mismatch);
    const work: DiversityCandidate = {
      sourceId: source.id.toString(),
      sourceName: source.name,
      subjectId: subject?.id.toString() ?? null,
      subjectName: subject?.name ?? null,
      title: input.title,
    };
    const diversity = diversityProblem(run.diversity, work, run.filters);
    if (diversity) return rule(diversity);
    let level = effectiveLevel(input.level, source.maxLevel);
    const fileUrl = level === 'FILE' && input.fileUrl ? input.fileUrl : null;
    if (level === 'FILE' && !fileUrl) level = 'LINK';
    if (fileUrl) {
      const f = await this.fetcher.check(fileUrl);
      if (!f.ok || f.source.id !== source.id) return refuse('Tệp phải thuộc cùng nguồn với trang mô tả');
    }
    const sourceUrl = fileUrl ?? pageUrl;
    if ((await this.duplicate({ url: sourceUrl })).duplicate || (await this.duplicate({ url: pageUrl })).duplicate) {
      return { ok: false, status: 'DUPLICATE', reason: 'Tài liệu này đã có trong thư viện hoặc đã được đề xuất.', remainingToday: await remainingToday() };
    }

    // Code tải trang mô tả (mọi mức) và tệp (mức FILE). Không tải được → không đề xuất.
    let pageText: string;
    let file: SourceFile | null = null;
    try {
      pageText = (await this.fetcher.page(pageUrl, run.health, run.pages)).text;
      if (fileUrl) file = await this.fetcher.file(fileUrl, run.health);
    } catch (err) {
      return refuse(err instanceof SafeFetchError ? err.message : 'Không tải được tài liệu');
    }
    if (file && (await this.shaTaken(file.sha256))) {
      return { ok: false, status: 'DUPLICATE', reason: 'Tệp này (cùng nội dung) đã có trong thư viện hoặc đã được đề xuất.', remainingToday: await remainingToday() };
    }

    // Chữ để kiểm trích dẫn: từng trang PDF; bản scan, MP3/MP4 và mức LINK dùng chữ của trang nguồn.
    let pages: string[] = [pageText];
    let pdfPages: number | null = null;
    let scanned = false;
    if (file?.type.mime === 'application/pdf') {
      try {
        const pdf = await readPdfPages(file.body, PROPOSE_PDF_LIMITS);
        pages = pdf.pages;
        pdfPages = pdf.total;
      } catch (err) {
        scanned = err instanceof DocumentTextError && err.code === 'scanned';
        if (!scanned) return refuse('Không đọc được tệp PDF (tệp lỗi hoặc quá phức tạp)');
      }
    }
    const { valid, dropped } = verifyCitations(input.points, pages);
    const base = {
      sourceId: source.id,
      sourceUrl,
      pageUrl,
      title: input.title.slice(0, 200),
      author: input.author?.slice(0, 200) || null,
      publisher: input.publisher?.slice(0, 200) || null,
      publishYear: input.publishYear ?? null,
      type: input.type,
      subjectId: subject?.id ?? null,
      gradeId: await gradeIdOf(this.prisma, input.gradeLevel),
      audience: input.audience,
      grades: { create: (await gradeIdsOf(this.prisma, gradeLevels)).map((gradeId) => ({ gradeId })) },
      points: { create: valid.map((p, i) => ({ seq: i + 1, text: p.text.slice(0, 500), page: p.page ?? null, quote: p.quote })) },
      runId: run.runId,
      license: input.license.slice(0, 500),
      ageScore: Math.round(input.ageScore),
      ageReason: input.ageReason.slice(0, 300),
      examName: input.type === 'EXAM' ? (input.examName?.slice(0, 200) ?? null) : null,
      examYear: input.type === 'EXAM' ? (input.examYear ?? null) : null,
      droppedPoints: dropped,
    };
    if (!enoughCitations(valid)) {
      // Bị bỏ: chỉ ghi số lượng, không lưu tệp, không báo ai, không tính vào 5 đề xuất/ngày.
      await this.prisma.libraryCandidate.create({ data: { ...base, level, status: 'DISCARDED' } }).catch((err) => {
        if (!isUniqueViolation(err)) throw err;
      });
      run.discarded++;
      // Đã tải tệp/trang mà sai trích dẫn: vẫn tính vào trần 2 đề xuất/nguồn của lượt (AI không thử mãi một nguồn).
      recordDiversity(run.diversity, work, 'discarded');
      return {
        ok: false,
        status: 'DISCARDED',
        reason: `Chỉ ${valid.length} ý có trích dẫn khớp nguyên văn với trang đã nêu (cần ít nhất 2). Đề xuất bị bỏ.`,
        remainingToday: await remainingToday(),
      };
    }

    // Đề thi: đáp án chính thức chỉ khi CODE tải được tệp đáp án (PDF) từ cùng nguồn.
    let answer: SourceFile | null = null;
    if (input.type === 'EXAM' && input.answerUrl) {
      try {
        const a = await this.fetcher.file(input.answerUrl, run.health);
        if (a.source.id === source.id && a.type.mime === 'application/pdf' && a.sha256 !== file?.sha256) answer = a;
      } catch {
        answer = null;
      }
    }
    const answerKey = answerKeyFor(input.type, answer ? { sha256: answer.sha256, sourceId: answer.source.id } : null, source.id);

    // Cất tệp, đáp án, ảnh bìa dự kiến vào KHO RIÊNG TƯ (chưa duyệt thì không có gì công khai).
    const stored: string[] = [];
    const put = async (key: string, body: Buffer, mime: string) => {
      await this.files.putObject(key, body, mime);
      stored.push(key);
      return key;
    };
    try {
      const official = answer && answerKey === 'OFFICIAL' ? answer : null;
      const fileKey = file ? await put(newPrivateKey(file.type), file.body, file.type.mime) : null;
      const answerFileKey = official ? await put(newPrivateKey(official.type), official.body, official.type.mime) : null;
      const cover = file?.type.mime === 'application/pdf' && !scanned ? await renderPdfCover(file.body) : null;
      const coverKey = cover ? await put(COVER_KEY(), cover, 'image/jpeg') : null;
      const row = await this.prisma.$transaction(async (tx) => {
        const record = async (key: string | null, body: Buffer | undefined, mimeType: string, sha256: string | null) =>
          key && body
            ? (
                await tx.privateFile.create({
                  data: { key, purpose: 'LIBRARY_CANDIDATE', filename: `de-xuat.${key.split('.').pop()}`, mimeType, size: BigInt(body.length), sha256, status: 'READY' },
                  select: { id: true },
                })
              ).id
            : null;
        return tx.libraryCandidate.create({
          data: {
            ...base,
            level,
            status: 'PENDING',
            fileId: await record(fileKey, file?.body, file?.type.mime ?? '', file?.sha256 ?? null),
            coverFileId: await record(coverKey, cover ?? undefined, 'image/jpeg', null),
            answerFileId: await record(answerFileKey, official?.body, 'application/pdf', official?.sha256 ?? null),
            pages: pdfPages,
            scanned,
            answerKey,
            answerUrl: official?.url ?? null,
          },
        });
      });
      await this.limits.increment(SCOUT_DAY_COUNTER[run.trigger], vnDayMark(), DAY_SEC);
      run.proposed++;
      recordDiversity(run.diversity, work, 'proposed');
      await this.audit.record({
        userId: null,
        channel: 'scheduler',
        action: 'library.candidate_propose',
        targetType: 'library_candidate',
        targetId: row.id.toString(),
        params: { domain: source.domain, type: row.type, level: row.level, trigger: run.trigger, ...(run.runId ? { runId: run.runId.toString() } : {}) },
        ok: true,
      });
      return { ok: true, status: 'PENDING', candidateId: row.id.toString(), level, answerKey, validPoints: valid.length, remainingToday: await remainingToday() };
    } catch (err) {
      for (const key of stored) await this.files.delete(key).catch(() => undefined);
      if (isUniqueViolation(err)) return { ok: false, status: 'DUPLICATE', reason: 'Tài liệu vừa được đề xuất.', remainingToday: await remainingToday() };
      this.logger.error(`Không lưu được đề xuất thư viện: ${describeError(err)}`);
      return refuse('Lỗi khi lưu đề xuất');
    }
  }

  // ── report_superseded ── văn bản chỉ đạo hết hiệu lực: CODE tải lại trang nguồn và kiểm câu trích, đúng mới tự ẩn.
  async reportSuperseded(itemId: string, quote: string, tally?: SourceTally, cache?: PageCache): Promise<{ hidden: boolean; reason: string }> {
    if (!/^\d{1,18}$/.test(itemId)) return { hidden: false, reason: 'Mã tài liệu không hợp lệ' };
    const item = await this.prisma.libraryItem.findFirst({
      where: { id: BigInt(itemId), status: 'PUBLISHED', origin: 'AI_SCOUT', candidate: { type: 'GUIDANCE' }, sourcePageUrl: { not: null } },
      select: { id: true, sourcePageUrl: true },
    });
    if (!item?.sourcePageUrl) return { hidden: false, reason: 'Không có văn bản chỉ đạo này trong danh sách cần đọc lại' };
    let text: string;
    try {
      text = (await this.fetcher.page(item.sourcePageUrl, tally, cache)).text;
    } catch (err) {
      return { hidden: false, reason: err instanceof SafeFetchError ? err.message : 'Không tải được trang nguồn' };
    }
    if (!supersededConfirmed(text, quote)) {
      return { hidden: false, reason: 'Câu trích không khớp nguyên văn trang nguồn hoặc không nói văn bản hết hiệu lực/được thay thế' };
    }
    const hidden = await this.hide.hide(item.id, 'SUPERSEDED', {});
    return { hidden, reason: hidden ? 'Đã tự ẩn và báo người duyệt' : 'Tài liệu không còn đang đăng' };
  }

  private async shaTaken(sha: string): Promise<boolean> {
    const [c, i] = await Promise.all([
      this.prisma.libraryCandidate.count({ where: { file: { sha256: sha }, status: { not: 'DISCARDED' } } }),
      this.prisma.libraryItem.count({ where: { sourceSha256: sha } }),
    ]);
    return c + i > 0;
  }

  // Tên môn do AI viết → môn trong CSDL (so không dấu); không khớp thì để trống (người duyệt chọn).
  private async subject(name: string | null | undefined): Promise<{ id: bigint; name: string } | null> {
    if (!name) return null;
    const wanted = normalizeSearch(name);
    const subjects = await this.prisma.subject.findMany({ select: { id: true, name: true } });
    return (
      subjects.find((s) => normalizeSearch(s.name) === wanted) ??
      subjects.find((s) => wanted.length >= 3 && normalizeSearch(s.name).includes(wanted)) ??
      null
    );
  }
}
