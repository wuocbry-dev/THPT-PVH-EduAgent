import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  addIsoDays,
  builtinOccasion,
  type BuiltinOccasion,
  type BuiltinOccasionStateDto,
  type CustomOccasionDto,
  type CustomOccasionInput,
  isBuiltinEnabled,
  isoDaysBetween,
  nextOccurrence,
  normalizeSearch,
  type OccasionOccurrence,
  occasionsBetween,
  SCHOOL_PROFILE_LIMITS,
  SETTING_META,
  type SchoolProfileDto,
  SOCIAL_OCCASION_NOTE_MAX,
  SOCIAL_OCCASION_RANGE_MAX_DAYS,
  SOCIAL_OCCASION_TITLE_MAX,
  SOCIAL_SUGGESTION_STAGES,
  type SocialCalendarDto,
  type SocialCalendarPostDto,
  type SocialOccasionRef,
  type SocialStatus,
  type SocialSuggestionDto,
  type SocialSuggestionStage,
  type SocialSuggestionStatus,
  VN_OCCASIONS,
  vnDateOf,
} from '@pvh/shared';
import { can, assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { cleanPlainText } from '../../common/utils/plain-text.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { injectionSignals } from '../agent/agent-guard-rules.js';
import { isStaffSubject } from '../agent/agent-tool-rules.js';
import type { AuditChannel } from '../audit-log/audit-log.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import {
  calendarQuerySchema,
  customOccasionSchema,
  occasionRefSchema,
  schoolProfileSchema,
  toggleBuiltinSchema,
  updateCustomOccasionSchema,
} from './dto/social-occasions.dto.js';
import { parseOr400 } from './social-accounts.service.js';
import { builtinOccasionRow, OCCASION_REF, occasionKeyOf, occasionRefKey } from './social-occasion-rules.js';
import { cardFieldsOf } from './social-rules.js';

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const ruleOf = (o: BuiltinOccasion): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (o.calendar === 'solar') return `${pad(o.day!)}/${pad(o.month!)}`;
  if (o.calendar === 'lunar') return `${o.day}/${o.month} âm lịch`;
  const base = builtinOccasion(o.relativeTo!);
  return o.offsetDays === -1 ? `Ngày trước ${base?.name ?? o.relativeTo}` : `${base?.name ?? o.relativeTo} ${o.offsetDays! > 0 ? '+' : ''}${o.offsetDays} ngày`;
};

// Bước 55 – dịp lễ cho lịch nội dung: dịp có sẵn (bật/tắt), dịp riêng của trường, hồ sơ trường cho AI, nháp soạn sẵn (đọc,
// bỏ qua). Ngày luôn do occasions.ts/lunar.ts tính. Quyền social:publish kiểm TRƯỚC khi đọc input hay tìm bản ghi; tool đọc
// list_occasions cho nhân sự (không có social:publish thì không thấy thông tin bài mạng xã hội).
@Injectable()
export class SocialOccasionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  // ───────────── Dữ liệu nền ─────────────

  async overrides(): Promise<Record<string, boolean>> {
    const rows = await this.prisma.occasion.findMany({ where: { code: { not: null } }, select: { code: true, enabled: true } });
    return Object.fromEntries(rows.map((r) => [r.code!, r.enabled]));
  }

  // Dòng occasions của một lần xảy ra. Dịp mới thêm vào VN_OCCASIONS mà CSDL chưa có thì tạo dòng ở đây.
  async occasionId(o: Pick<OccasionOccurrence, 'key' | 'customId'>): Promise<bigint> {
    if (o.customId) return BigInt(o.customId);
    const builtin = builtinOccasion(o.key);
    if (!builtin) throw new BadRequestException('Dịp không có trong danh sách');
    return (await this.prisma.occasion.upsert({ where: { code: builtin.key }, create: builtinOccasionRow(builtin), update: {}, select: { id: true } })).id;
  }

  async customInputs(where: Prisma.OccasionWhereInput = {}): Promise<CustomOccasionInput[]> {
    const rows = await this.prisma.occasion.findMany({ where: { ...where, code: null }, orderBy: { id: 'asc' } });
    return rows.map((r) => ({
      id: r.id.toString(),
      title: r.title,
      calendar: r.calendar,
      month: r.month,
      day: r.day,
      year: r.year,
      tone: r.tone,
      motif: r.motif as CustomOccasionInput['motif'],
      enabled: r.enabled,
      note: r.note,
    }));
  }

  async occurrences(from: string, to: string, includeDisabled = false): Promise<OccasionOccurrence[]> {
    const [overrides, custom] = await Promise.all([this.overrides(), this.customInputs()]);
    return occasionsBetween(from, to, custom, { overrides, includeDisabled });
  }

  // Một lần xảy ra cụ thể của một dịp (dịp có sẵn hoặc dịp riêng) đúng ngày `occursOn`; không khớp → 400 (không đoán ngày).
  async resolveOccurrence(ref: SocialOccasionRef): Promise<OccasionOccurrence> {
    const occasionKey = ref.occasionKey || null;
    const customId = ref.customId || null;
    if (!!occasionKey === !!customId) throw new BadRequestException('Chọn đúng một dịp (dịp có sẵn hoặc dịp riêng của trường)');
    let custom: CustomOccasionInput[] = [];
    if (occasionKey) {
      if (!builtinOccasion(occasionKey)) throw new BadRequestException('Dịp không có trong danh sách');
    } else {
      custom = await this.customInputs({ id: parseId(customId!) });
      if (!custom.length) throw new NotFoundException('Không tìm thấy dịp riêng của trường');
    }
    const key = occasionRefKey(occasionKey, customId)!;
    const found = occasionsBetween(ref.occursOn, ref.occursOn, custom, { overrides: await this.overrides(), includeDisabled: true }).find((o) => o.key === key);
    if (!found) throw new BadRequestException('Dịp này không rơi vào ngày đã chọn (ngày của dịp do hệ thống tính)');
    return found;
  }

  // ───────────── Lịch tháng ─────────────

  async calendar(actor: AuthUser, query: unknown): Promise<SocialCalendarDto> {
    assertPermission(actor, 'social:publish');
    const q = parseOr400(calendarQuerySchema, query);
    const span = isoDaysBetween(q.from, q.to);
    if (span < 0) throw new BadRequestException('Ngày bắt đầu phải trước ngày kết thúc');
    if (span > SOCIAL_OCCASION_RANGE_MAX_DAYS) throw new BadRequestException(`Khoảng ngày tối đa ${SOCIAL_OCCASION_RANGE_MAX_DAYS} ngày`);
    const today = vnDateOf();
    const [overrides, custom, customRows] = await Promise.all([
      this.overrides(),
      this.customInputs(),
      this.prisma.occasion.findMany({ where: { code: null }, include: { creator: { select: { fullName: true } } }, orderBy: [{ month: 'asc' }, { day: 'asc' }, { id: 'asc' }] }),
    ]);
    const occasions = occasionsBetween(q.from, q.to, custom, { overrides, includeDisabled: q.all });
    const fromDate = new Date(`${q.from}T00:00:00+07:00`);
    const toDate = new Date(`${addIsoDays(q.to, 1)}T00:00:00+07:00`);
    const [posts, suggestions] = await Promise.all([
      this.prisma.socialPost.findMany({
        where: {
          OR: [
            { status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'REMINDED'] }, publishAt: { gte: fromDate, lt: toDate } },
            { occasionDate: { gte: dateOnly(q.from), lte: dateOnly(q.to) }, status: { not: 'CANCELLED' } },
          ],
        },
        include: { post: { select: { title: true } }, event: { select: { title: true } }, occasion: OCCASION_REF, cardFields: true, targets: { select: { channel: true }, orderBy: { channel: 'asc' } } },
        orderBy: [{ publishAt: 'asc' }, { id: 'asc' }],
        take: 500,
      }),
      this.prisma.occasionSuggestion.findMany({ where: { occursOn: { gte: dateOnly(q.from), lte: dateOnly(q.to) } }, include: { occasion: OCCASION_REF }, orderBy: [{ occursOn: 'asc' }, { id: 'asc' }] }),
    ]);
    return {
      from: q.from,
      to: q.to,
      today,
      occasions,
      posts: posts.map((p): SocialCalendarPostDto => ({
        id: p.id.toString(),
        title: p.post?.title ?? p.event?.title ?? (cardFieldsOf(p.cardFields).headline || 'Bài tự do'),
        publishAt: p.publishAt?.toISOString() ?? null,
        status: p.status as SocialStatus,
        channels: p.targets.map((t) => t.channel),
        occasionKey: p.occasion ? occasionKeyOf(p.occasion) : null,
        occasionDate: p.occasionDate ? isoDay(p.occasionDate) : null,
      })),
      suggestions: suggestions.map((s) => this.suggestionDto(s)),
      builtin: VN_OCCASIONS.map((o) => ({
        key: o.key,
        name: o.name,
        calendar: o.calendar,
        rule: ruleOf(o),
        category: o.category,
        tone: o.tone,
        motif: o.motif,
        defaultOn: o.defaultOn,
        enabled: isBuiltinEnabled(o, overrides),
        note: o.note ?? null,
        nextDate: nextOccurrence(o, today)?.date ?? null,
      })) satisfies BuiltinOccasionStateDto[],
      custom: customRows.map((r): CustomOccasionDto => {
        const input = custom.find((c) => c.id === r.id.toString())!;
        return {
          id: r.id.toString(),
          title: r.title,
          calendar: r.calendar,
          month: r.month,
          day: r.day,
          year: r.year,
          tone: input.tone,
          motif: input.motif,
          note: r.note,
          enabled: r.enabled,
          createdByName: r.creator?.fullName ?? '',
          nextDate: nextOccurrence(input, today)?.date ?? null,
        };
      }),
    };
  }

  suggestionDto(s: Prisma.OccasionSuggestionGetPayload<{ include: { occasion: typeof OCCASION_REF } }>): SocialSuggestionDto {
    const draft = (s.draft ?? null) as { variants?: { facebookText?: string | null; zaloTitle?: string | null; zaloText?: string | null }[]; cards?: unknown[] } | null;
    const v = draft?.variants?.[0];
    return {
      id: s.id.toString(),
      occasionKey: occasionKeyOf(s.occasion),
      occursOn: isoDay(s.occursOn),
      stage: s.stage as SocialSuggestionStage,
      status: s.status as SocialSuggestionStatus,
      facebookText: v?.facebookText ?? null,
      zaloTitle: v?.zaloTitle ?? null,
      zaloText: v?.zaloText ?? null,
      cards: draft?.cards?.length ?? 0,
      failReason: s.failReason,
      socialPostId: s.socialPostId?.toString() ?? null,
    };
  }

  // ───────────── Dịp riêng, bật/tắt dịp có sẵn ─────────────

  async createCustom(actor: AuthUser, body: unknown, ip?: string): Promise<CustomOccasionDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(customOccasionSchema, body);
    const title = cleanPlainText(input.title, SOCIAL_OCCASION_TITLE_MAX);
    if (!title) throw new BadRequestException('Chưa nhập tên dịp');
    const row = await this.prisma.occasion.create({
      data: {
        title,
        calendar: input.calendar,
        month: input.month,
        day: input.day,
        year: input.year ?? null,
        tone: input.tone,
        motif: input.motif,
        note: cleanPlainText(input.note, SOCIAL_OCCASION_NOTE_MAX),
        enabled: input.enabled,
        createdBy: BigInt(actor.id),
      },
    });
    await this.record(actor, 'social.occasion_create', row.id.toString(), ip, { title: row.title, calendar: row.calendar });
    return this.customDto(row.id);
  }

  async updateCustom(actor: AuthUser, id: string, body: unknown, ip?: string): Promise<CustomOccasionDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(updateCustomOccasionSchema, body);
    const row = await this.prisma.occasion.findFirst({ where: { id: parseId(id), code: null } });
    if (!row) throw new NotFoundException('Không tìm thấy dịp riêng của trường');
    // Kiểm lại cả bản ghi sau khi ghép (ngày hợp lệ theo lịch, giọng – hoạ tiết).
    const merged = parseOr400(customOccasionSchema, {
      title: input.title ?? row.title,
      calendar: input.calendar ?? row.calendar,
      month: input.month ?? row.month,
      day: input.day ?? row.day,
      year: input.year === undefined ? row.year : input.year,
      tone: input.tone ?? row.tone,
      motif: input.motif ?? row.motif,
      note: input.note === undefined ? row.note : input.note,
      enabled: input.enabled ?? row.enabled,
    });
    const title = cleanPlainText(merged.title, SOCIAL_OCCASION_TITLE_MAX);
    if (!title) throw new BadRequestException('Chưa nhập tên dịp');
    await this.prisma.occasion.update({
      where: { id: row.id },
      data: {
        title,
        calendar: merged.calendar,
        month: merged.month,
        day: merged.day,
        year: merged.year ?? null,
        tone: merged.tone,
        motif: merged.motif,
        note: cleanPlainText(merged.note, SOCIAL_OCCASION_NOTE_MAX),
        enabled: merged.enabled,
      },
    });
    await this.record(actor, 'social.occasion_update', row.id.toString(), ip, { title });
    return this.customDto(row.id);
  }

  // Xoá dịp riêng: nháp soạn sẵn của dịp bị xoá theo (khoá ngoại CASCADE); bài mạng xã hội giữ lại, cột dịp về rỗng.
  async deleteCustom(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'social:publish');
    const row = await this.prisma.occasion.findFirst({ where: { id: parseId(id), code: null } });
    if (!row) throw new NotFoundException('Không tìm thấy dịp riêng của trường');
    await this.prisma.$transaction([
      this.prisma.socialPost.updateMany({ where: { occasionId: row.id }, data: { occasionId: null, occasionDate: null } }),
      this.prisma.occasion.delete({ where: { id: row.id } }),
    ]);
    await this.record(actor, 'social.occasion_delete', row.id.toString(), ip, { title: row.title });
  }

  async setBuiltin(actor: AuthUser, key: string, body: unknown, ip?: string): Promise<BuiltinOccasionStateDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(toggleBuiltinSchema, body);
    const o = builtinOccasion(key);
    if (!o) throw new NotFoundException('Dịp không có trong danh sách');
    await this.prisma.occasion.upsert({ where: { code: key }, create: { ...builtinOccasionRow(o), enabled: input.enabled }, update: { enabled: input.enabled } });
    await this.record(actor, 'social.occasion_toggle', null, ip, { key, title: o.name, enabled: input.enabled });
    const today = vnDateOf();
    return {
      key: o.key,
      name: o.name,
      calendar: o.calendar,
      rule: ruleOf(o),
      category: o.category,
      tone: o.tone,
      motif: o.motif,
      defaultOn: o.defaultOn,
      enabled: input.enabled,
      note: o.note ?? null,
      nextDate: nextOccurrence(o, today)?.date ?? null,
    };
  }

  private async customDto(id: bigint): Promise<CustomOccasionDto> {
    const r = await this.prisma.occasion.findUniqueOrThrow({ where: { id }, include: { creator: { select: { fullName: true } } } });
    const input = (await this.customInputs({ id }))[0]!;
    return {
      id: r.id.toString(),
      title: r.title,
      calendar: r.calendar,
      month: r.month,
      day: r.day,
      year: r.year,
      tone: input.tone,
      motif: input.motif,
      note: r.note,
      enabled: r.enabled,
      createdByName: r.creator?.fullName ?? '',
      nextDate: nextOccurrence(input, vnDateOf())?.date ?? null,
    };
  }

  // ───────────── Bỏ qua dịp năm nay ─────────────

  // Đánh dấu cả hai mốc (7 ngày, 1 ngày) của lần xảy ra này là DISMISSED → job không soạn nháp, không nhắc. Nháp đã dùng giữ.
  async dismiss(actor: AuthUser, body: unknown, ip?: string): Promise<SocialSuggestionDto[]> {
    assertPermission(actor, 'social:publish');
    const ref = parseOr400(occasionRefSchema, body);
    const o = await this.resolveOccurrence(ref);
    const where = { occasionId: await this.occasionId(o), occursOn: dateOnly(o.date) };
    for (const stage of SOCIAL_SUGGESTION_STAGES) {
      const existing = await this.prisma.occasionSuggestion.findFirst({ where: { ...where, stage } });
      if (existing) {
        if (existing.status !== 'USED') await this.prisma.occasionSuggestion.update({ where: { id: existing.id }, data: { status: 'DISMISSED', usedBy: BigInt(actor.id) } });
        continue;
      }
      try {
        await this.prisma.occasionSuggestion.create({ data: { ...where, stage, status: 'DISMISSED', usedBy: BigInt(actor.id) } });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err; // lượt quét vừa tạo cùng lúc: lần bấm sau sẽ đánh dấu
      }
    }
    await this.record(actor, 'social.occasion_dismiss', o.customId, ip, { key: o.key, title: o.name, occursOn: o.date });
    const rows = await this.prisma.occasionSuggestion.findMany({ where, include: { occasion: OCCASION_REF } });
    return rows.map((s) => this.suggestionDto(s));
  }

  // ───────────── Hồ sơ trường ─────────────

  async profile(actor: AuthUser): Promise<SchoolProfileDto> {
    assertPermission(actor, 'social:publish');
    return this.profileDto();
  }

  async profileDto(): Promise<SchoolProfileDto> {
    const r = await this.prisma.schoolProfile.findUnique({ where: { id: 1 }, include: { updater: { select: { fullName: true } } } });
    return {
      foundedYear: r?.foundedYear ?? null,
      motto: r?.motto ?? null,
      traditions: r?.traditions ?? null,
      achievements: r?.achievements ?? null,
      voice: r?.voice ?? null,
      updatedAt: r?.updatedAt.toISOString() ?? null,
      updatedByName: r?.updater?.fullName ?? null,
    };
  }

  // Mọi ô qua cùng hàm làm sạch chữ thường (bỏ thẻ HTML, ký tự điều khiển). Câu nghi tiêm lệnh chỉ đánh dấu và đếm trong
  // audit, không chặn (hồ sơ luôn vào prompt ở dạng khối dữ liệu). Audit chỉ ghi tên ô đã đổi, không ghi nội dung.
  async updateProfile(actor: AuthUser, body: unknown, ip?: string): Promise<SchoolProfileDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(schoolProfileSchema, body);
    const before = await this.profileDto();
    const next = {
      foundedYear: input.foundedYear === undefined ? before.foundedYear : input.foundedYear,
      motto: input.motto === undefined ? before.motto : cleanPlainText(input.motto, SCHOOL_PROFILE_LIMITS.motto),
      traditions: input.traditions === undefined ? before.traditions : cleanPlainText(input.traditions, SCHOOL_PROFILE_LIMITS.traditions),
      achievements: input.achievements === undefined ? before.achievements : cleanPlainText(input.achievements, SCHOOL_PROFILE_LIMITS.achievements),
      voice: input.voice === undefined ? before.voice : cleanPlainText(input.voice, SCHOOL_PROFILE_LIMITS.voice),
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== before[k]);
    if (!changed.length) return before;
    const flagged = [next.motto, next.traditions, next.achievements, next.voice].reduce((n, t) => n + (t ? injectionSignals(t) : 0), 0);
    await this.prisma.schoolProfile.upsert({ where: { id: 1 }, create: { id: 1, name: SETTING_META['school.name'].defaultValue, ...next, updatedBy: BigInt(actor.id) }, update: { ...next, updatedBy: BigInt(actor.id) } });
    await this.audit.record({ userId: actor.id, channel: 'web', action: 'social.profile_update', targetType: 'school_profile', targetId: '1', params: { fields: changed, flagged }, ok: true, ip });
    return this.profileDto();
  }

  // ───────────── Trợ lý AI, bản tin ─────────────

  // Tool list_occasions: nhân sự xem dịp (ngày dương/âm do code tính, giọng). Thông tin bài đã hẹn chỉ khi có social:publish.
  async listForTool(actor: AuthUser, input: { from?: string; to?: string; query?: string }): Promise<{ items: Record<string, unknown>[]; note: string }> {
    if (!isStaffSubject(actor)) throw new ForbiddenException('Chỉ nhân sự nhà trường xem được lịch dịp lễ');
    const today = vnDateOf();
    const from = input.from ?? today;
    const to = input.to ?? addIsoDays(from, input.query ? SOCIAL_OCCASION_RANGE_MAX_DAYS : 60);
    const span = isoDaysBetween(from, to);
    if (span < 0 || span > SOCIAL_OCCASION_RANGE_MAX_DAYS) throw new BadRequestException(`Khoảng ngày tối đa ${SOCIAL_OCCASION_RANGE_MAX_DAYS} ngày`);
    let list = await this.occurrences(from, to, true);
    if (input.query) {
      const q = normalizeSearch(input.query);
      list = list.filter((o) => normalizeSearch(o.name).includes(q) || q.includes(normalizeSearch(o.name)));
    }
    const showPosts = can(actor, 'social:publish');
    const posts = showPosts && list.length
      ? await this.prisma.socialPost.findMany({
          where: { status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'REMINDED'] }, occasionDate: { gte: dateOnly(from), lte: dateOnly(to) } },
          select: { occasion: OCCASION_REF, occasionDate: true, status: true, publishAt: true },
        })
      : [];
    return {
      items: list.slice(0, 40).map((o) => {
        const post = posts.find((p) => p.occasion && occasionKeyOf(p.occasion) === o.key && p.occasionDate && isoDay(p.occasionDate) === o.date);
        return {
          occasionKey: o.custom ? null : o.key,
          customOccasionId: o.customId,
          name: o.name,
          date: o.date,
          lunarDate: o.lunarLabel,
          tone: o.tone === 'solemn' ? 'trang trọng (không emoji, không "chúc mừng")' : 'vui, chúc mừng',
          motif: o.motif,
          enabled: o.enabled,
          note: o.note,
          ...(showPosts ? { socialPost: post ? { status: post.status, publishAt: post.publishAt?.toISOString() ?? null } : null } : {}),
        };
      }),
      note: list.length
        ? 'Ngày do hệ thống tính (âm lịch đã đổi sang dương lịch). Chỉ dùng đúng các ngày này.'
        : 'Không có dịp nào khớp trong khoảng này. Dịp có ngày thay đổi theo năm (kỳ thi, lịch của Sở…) chưa có ngày: người có quyền thêm ở Lịch nội dung → Dịp của trường. Không tự đoán ngày.',
    };
  }

  // Bản tin sáng: dịp đang bật trong 7 ngày tới (chỉ tên + ngày) cho người có social:publish.
  async upcoming(user: AuthUser, now: Date, days = 7): Promise<{ name: string; date: string }[] | null> {
    if (!can(user, 'social:publish')) return null;
    const today = vnDateOf(now);
    return (await this.occurrences(today, addIsoDays(today, days))).map((o) => ({ name: o.name, date: o.date }));
  }

  // targetId chỉ là id dịp riêng (số); dịp có sẵn ghi khoá trong params.
  private record(actor: AuthUser, action: string, id: string | null, ip: string | undefined, params: Record<string, unknown>, channel: AuditChannel = 'web') {
    return this.audit.record({ userId: actor.id, channel, action, targetType: 'social_occasion', targetId: id ?? undefined, params, ok: true, ip });
  }
}
