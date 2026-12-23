import { createHash } from 'node:crypto';
import { BadRequestException, HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EVENT_REMIND_NAMES, PLAN_MAX_STEPS_DEFAULT, PLAN_MAX_STEPS_LIMIT, type EventRemindOffset, PLAN_STEP_KIND_NAMES, portalSections, portalsFor, PORTAL_INFO, type AgentActionDto, type PlanStepKind } from '@pvh/shared';
import { z } from 'zod';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { ACTION_TTL_MS, AgentActionsService, PLAN_TOOL, type PlanRunner } from '../agent-actions/agent-actions.service.js';
import { AnnouncementsService } from '../announcements/announcements.service.js';
import { createAnnouncementSchema } from '../announcements/dto/announcements.dto.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import { createEventSchema } from '../events/dto/events.dto.js';
import { EventsService } from '../events/events.service.js';
import { postManageUrl } from '../posts/post-links.js';
import { PostsService } from '../posts/posts.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { SocialPostsService } from '../social/social-posts.service.js';
import { createTaskSchema } from '../tasks/dto/tasks.dto.js';
import { TasksService } from '../tasks/tasks.service.js';
import { TimetableSubstitutionsService } from '../timetable/timetable-substitutions.service.js';
import {
  compactPlan,
  oneLine,
  planSelection,
  planStatus,
  planSummary,
  postRef,
  previewRefs,
  refProblem,
  refSteps,
  substitute,
  vnDateTime,
  type Dropped,
} from './plan-rules.js';
import { planStepSchema, textToHtml, type PlanStep, type StepOf } from './plan-steps.js';

type Meta = { channel: AuditChannel; ip?: string };

// Kết quả một bước: câu báo, liên kết tới thứ đã tạo (trang quản lý trên web) và các trường cho bước sau ({{buocN.…}}).
interface StepResult {
  message: string;
  link: string | null;
  fields: Record<string, string>;
}

export interface ProposePlanResult {
  action: (AgentActionDto & { duplicate?: boolean }) | null;
  dropped: Dropped[];
}

const messageOf = (err: unknown): string =>
  err instanceof z.ZodError ? z.prettifyError(err) : err instanceof HttpException || err instanceof Error ? err.message : String(err);

// Bước 39 – kế hoạch nhiều bước của Trợ lý AI, xác nhận một lần.
// - Đề xuất (`propose`): kiểm quyền và dữ liệu TỪNG BƯỚC ngay lúc đề xuất bằng hàm xem trước của service nghiệp vụ;
//   bước thiếu quyền/sai dữ liệu bị bỏ khỏi kế hoạch kèm lý do (bước dựa vào nó cũng bị bỏ). Thẻ xác nhận ghi rõ từng
//   bước: đối tượng, số người nhận, giờ, tiêu đề (lớp chặn cuối nếu câu chèn lệnh trong tài liệu nhét thêm bước).
// - Chạy (`run`, gọi từ AgentActionsService.confirm sau khi PENDING → RUNNING): lần lượt các bước đã chọn, mỗi bước đi qua
//   đúng service như trên web (kiểm quyền lại, làm sạch nội dung, audit kênh web/telegram). Một bước lỗi → dừng, các bước
//   sau NOT_RUN; không tự hoàn tác, tin kết quả kèm liên kết tới từng thứ đã tạo.
@Injectable()
export class AgentPlansService implements PlanRunner, OnModuleInit {
  private readonly webOrigin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly actions: AgentActionsService,
    private readonly events: EventsService,
    private readonly announcements: AnnouncementsService,
    private readonly tasks: TasksService,
    private readonly posts: PostsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditLogService,
    private readonly substitutions: TimetableSubstitutionsService,
    private readonly social: SocialPostsService,
    config: ConfigService<Env, true>,
  ) {
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true }).replace(/\/+$/, '');
  }

  onModuleInit(): void {
    this.actions.registerPlanRunner(this);
  }

  async maxSteps(): Promise<number> {
    const n = Number(await this.settings.effective('agent.plan_max_steps'));
    return Number.isInteger(n) && n >= 1 && n <= PLAN_MAX_STEPS_LIMIT ? n : PLAN_MAX_STEPS_DEFAULT;
  }

  async propose(user: AuthUser, input: { title: string; steps: PlanStep[] }, channel: AuditChannel): Promise<ProposePlanResult> {
    await this.actions.assertSensitiveEnabled();
    const max = await this.maxSteps();
    // Bước 40: các tiết dạy thay (và lịch nghỉ) chỉ tính vào trần cứng PLAN_MAX_STEPS_LIMIT để sắp được nhiều tiết trong một lần.
    const others = input.steps.filter((s) => s.kind !== 'create_substitution' && s.kind !== 'record_absence').length;
    if (others > max || input.steps.length > PLAN_MAX_STEPS_LIMIT) {
      throw new BadRequestException(`Một kế hoạch tối đa ${max} bước (kế hoạch dạy thay tối đa ${PLAN_MAX_STEPS_LIMIT} bước); hãy tách thành nhiều kế hoạch`);
    }

    const kinds = input.steps.map((s) => s.kind);
    const rejected = new Map<number, string>();
    const parsed: PlanStep[] = [];
    for (const [i, raw] of input.steps.entries()) {
      const position = i + 1;
      try {
        const step = planStepSchema.parse(raw);
        parsed[i] = step;
        const problem = refProblem(position, step, kinds);
        if (problem) throw new BadRequestException(problem);
        await this.check(user, step, input.steps, position);
      } catch (err) {
        rejected.set(position, messageOf(err));
      }
    }
    const compact = compactPlan(
      input.steps.map((s, i) => ({ kind: s.kind, data: (parsed[i] ?? s) as unknown as Record<string, unknown> })),
      rejected,
    );
    const { dropped } = compact;
    const kept = compact.kept.map((s) => s.data as unknown as PlanStep);
    const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 120);
    const auditParams = { steps: kept.length, kinds: kept.map((s) => s.kind), dropped: dropped.length };
    if (kept.length === 0) {
      await this.audit.record({ userId: user.id, channel, action: 'agent_action.plan_propose', params: auditParams, ok: false, error: 'Không còn bước nào thực hiện được' });
      return { action: null, dropped };
    }

    // Câu mô tả dựng lại trên kế hoạch đã gom (số bước và tham chiếu đã đánh số lại), không sửa chữ người dùng viết.
    const rows: { position: number; kind: PlanStepKind; data: Prisma.InputJsonObject; description: string }[] = [];
    for (const [i, step] of kept.entries()) {
      rows.push({
        position: i + 1,
        kind: step.kind,
        data: step as unknown as Prisma.InputJsonObject,
        description: (await this.check(user, step, kept, i + 1)).slice(0, 1500),
      });
    }
    const fingerprint = createHash('sha256').update(JSON.stringify([title, rows.map((r) => [r.kind, r.data])])).digest('hex');
    const pending = await this.prisma.agentAction.findMany({
      where: { userId: BigInt(user.id), toolName: PLAN_TOOL, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    const same = pending.find((r) => (r.args as { fingerprint?: string }).fingerprint === fingerprint);
    if (same) return { action: { ...(await this.actions.dto(same)), duplicate: true }, dropped };

    const action = await this.prisma.agentAction.create({
      data: {
        userId: BigInt(user.id),
        toolName: PLAN_TOOL,
        args: { postId: '', title, description: `Kế hoạch "${title}" (${rows.length} bước)`, fingerprint },
        expiresAt: new Date(Date.now() + ACTION_TTL_MS),
        steps: { create: rows },
      },
    });
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'agent_action.plan_propose',
      targetType: 'agent_action',
      targetId: action.id.toString(),
      params: auditParams,
      ok: true,
    });
    return { action: await this.actions.dto(action), dropped };
  }

  // ───────────── Kiểm từng bước lúc đề xuất (không ghi gì) ─────────────

  private async check(user: AuthUser, step: PlanStep, all: readonly PlanStep[], position: number): Promise<string> {
    switch (step.kind) {
      case 'create_event': {
        const input = this.eventInput(step);
        const p = await this.events.previewCreate(user, input);
        return previewRefs(
          `Tạo sự kiện "${oneLine(p.title, 120)}" – đối tượng: ${p.targetLabel} – từ ${vnDateTime(step.startAt)} đến ${vnDateTime(step.endAt)}${step.location ? ` – tại ${oneLine(step.location, 80)}` : ''}` +
            // Bước 43: mốc nhắc và "quan trọng" phải hiện trong câu xác nhận.
            ` – ${p.remindOffsets.length ? `nhắc ${p.remindOffsets.map((m) => (EVENT_REMIND_NAMES[m as EventRemindOffset] ?? `trước ${m} phút`).toLowerCase()).join(', ')}` : 'không nhắc'}` +
            (p.important ? ' – đánh dấu quan trọng' : ''),
        );
      }
      case 'send_announcement': {
        const p = await this.announcements.previewCreate(user, this.announcementInput(step));
        const when = p.publishAt ? `hẹn gửi lúc ${vnDateTime(p.publishAt)}` : 'gửi ngay khi bạn bấm Thực hiện';
        return previewRefs(
          `Gửi thông báo "${oneLine(p.title, 120)}" tới ${p.targetLabel} (${p.recipients} người nhận) – ${when}${p.important ? ` – đánh dấu quan trọng, gửi email cho ${p.emailRecipients} người` : ''}\n   Nội dung: ${oneLine(step.content, 200)}`,
        );
      }
      case 'create_task': {
        const p = await this.tasks.previewCreate(user, this.taskInput(step));
        return previewRefs(
          `Giao việc "${oneLine(p.title, 120)}" cho ${p.groupsLabel || 'người được chọn'} (${p.recipients} người nhận) – hạn ${vnDateTime(step.dueAt)}`,
        );
      }
      case 'create_post_draft': {
        const p = await this.posts.previewNewPost(user, this.draftInput(step));
        const files = [p.images ? `${p.images} ảnh` : '', p.videos ? `${p.videos} video` : '', p.attachments ? `${p.attachments} tệp đính kèm` : '']
          .filter(Boolean)
          .join(', ');
        return previewRefs(
          `Tạo bài NHÁP "${oneLine(p.title, 120)}" (chuyên mục ${p.categoryName ?? 'chưa chọn'}${files ? `, ${files}` : ''}) – chưa hiện trên website\n   Sapo: ${oneLine(p.summary || '(chưa có)', 200)}`,
        );
      }
      case 'submit_post': {
        const ref = postRef(step.postId);
        if (ref) {
          assertPermission(user, 'post:create');
          if (all[ref - 1]?.kind !== 'create_post_draft') throw new BadRequestException(`Bước ${ref} không phải bước tạo bài nháp`);
          return `Gửi duyệt bài nháp tạo ở bước ${ref}`;
        }
        const p = await this.posts.previewTransition(user, step.postId, 'submit');
        return `Gửi duyệt bài "${oneLine(p.title, 120)}"`;
      }
      case 'schedule_post': {
        const at = new Date(step.publishAt);
        if (at.getTime() <= Date.now()) throw new BadRequestException('Giờ hẹn đăng phải ở tương lai');
        const ref = postRef(step.postId);
        if (ref) {
          assertPermission(user, 'post:approve');
          assertPermission(user, 'post:schedule');
          const submitted = all
            .slice(ref, position - 1)
            .some((s) => s.kind === 'submit_post' && postRef(s.postId) === ref);
          if (all[ref - 1]?.kind !== 'create_post_draft' || !submitted) {
            throw new BadRequestException(`Bài nháp ở bước ${ref} phải được gửi duyệt (submit_post) ở một bước trước khi hẹn đăng`);
          }
          return `Duyệt bài nháp tạo ở bước ${ref} và HẸN ĐĂNG lên website lúc ${vnDateTime(step.publishAt)}`;
        }
        const p = await this.posts.previewTransition(user, step.postId, 'approve', { publishAt: at });
        return `Duyệt bài "${oneLine(p.title, 120)}" và HẸN ĐĂNG lên website lúc ${vnDateTime(step.publishAt)}`;
      }
      case 'remind_task': {
        const p = await this.tasks.previewRemind(user, step.taskId);
        if (p.pending === 0) throw new BadRequestException(`Mọi người đã xong việc "${p.title}"`);
        if (p.remindedToday) throw new BadRequestException(`Việc "${p.title}" đã được nhắc trong hôm nay (tối đa 1 lần/ngày)`);
        return `Nhắc ${p.pending} người chưa xong việc "${oneLine(p.title, 120)}" (Telegram nếu đã liên kết, không thì trên web)${
          step.message ? `\n   Lời nhắc: Chào <họ tên>, ${oneLine(step.message, 300)}` : ''
        }`;
      }
      case 'record_absence': {
        const name = await this.substitutions.previewAbsence(user, this.absenceInput(step));
        const session = step.session === 'MORNING' ? 'buổi sáng' : step.session === 'AFTERNOON' ? 'buổi chiều' : 'cả ngày';
        const range = step.fromDate === step.toDate ? `ngày ${vnDay(step.fromDate)}` : `từ ${vnDay(step.fromDate)} đến ${vnDay(step.toDate)}`;
        return `Ghi ${name} nghỉ ${session} ${range}${step.reason ? ` (${oneLine(step.reason, 80)})` : ''}`;
      }
      case 'create_substitution': {
        const earlier = all.slice(0, position - 1);
        const pendingAbsences = earlier.flatMap((s) =>
          s.kind === 'record_absence' ? [{ teacherId: s.teacherId, fromDate: s.fromDate, toDate: s.toDate, session: s.session }] : [],
        );
        const pendingItems = earlier.flatMap((s) => (s.kind === 'create_substitution' ? [this.substitutionItem(s)] : []));
        const p = await this.substitutions.previewItem(user, this.substitutionItem(step), { pendingAbsences, pendingItems });
        return `Dạy thay ${p.description}${p.warnings.length ? `\n   Lưu ý: ${p.warnings.join('; ')}` : ''}`;
      }
      case 'share_to_social': {
        // Bài nháp tạo trong kế hoạch: phải có bước hẹn đăng web trước, giờ chia sẻ không sớm hơn giờ đăng web.
        const ref = postRef(step.postId);
        if (ref) {
          assertPermission(user, 'social:publish');
          const webAt = all
            .slice(ref, position - 1)
            .flatMap((s) => (s.kind === 'schedule_post' && postRef(s.postId) === ref ? [new Date(s.publishAt)] : []))
            .at(-1);
          if (all[ref - 1]?.kind !== 'create_post_draft' || !webAt) {
            throw new BadRequestException(`Bài nháp ở bước ${ref} phải được hẹn đăng lên website (schedule_post) ở một bước trước khi chia sẻ`);
          }
          if (webAt > new Date(step.publishAt)) throw new BadRequestException('Giờ chia sẻ mạng xã hội không được sớm hơn giờ đăng bài trên website');
        }
        const p = await this.social.previewShare(user, { ...this.shareTexts(step), postId: ref ? null : step.postId, channels: step.channels, publishAt: step.publishAt });
        return `Chia sẻ ${ref ? `bài tạo ở bước ${ref}` : 'bài'} lên mạng xã hội (ảnh thẻ mẫu ${step.template}): ${p.summary}\n   Tiêu đề ảnh: ${oneLine(step.headline, 80)}${
          step.facebookText ? `\n   Facebook: ${oneLine(step.facebookText, 200)}` : ''
        }`;
      }
    }
  }

  // ───────────── Chạy kế hoạch ─────────────

  async run(user: AuthUser, actionId: bigint, meta: Meta): Promise<{ status: 'DONE' | 'FAILED'; message: string }> {
    const steps = await this.prisma.agentActionStep.findMany({ where: { actionId }, orderBy: { position: 'asc' } });
    // Bước 40: tiết trống của các bước dạy thay báo học sinh MỘT lần sau cùng (gom theo lớp–ngày).
    const freeRows: Awaited<ReturnType<TimetableSubstitutionsService['create']>> = [];
    const selection = planSelection(steps.map((s) => ({ position: s.position, selected: s.selected, deps: refSteps(s.data) })));
    const results = new Map<number, Record<string, string>>();
    const summary: { position: number; status: 'DONE' | 'FAILED' | 'SKIPPED' | 'NOT_RUN'; message: string; link?: string | null }[] = [];
    let failed = false;
    for (const s of steps) {
      const label = PLAN_STEP_KIND_NAMES[s.kind as PlanStepKind] ?? s.kind;
      const pick = selection.get(s.position)!;
      if (failed || !pick.run) {
        const status = failed ? 'NOT_RUN' : 'SKIPPED';
        const message = failed ? `${label}: chưa chạy vì bước trước bị lỗi` : `${label}: bỏ qua (${pick.reason})`;
        await this.prisma.agentActionStep.update({ where: { actionId_position: { actionId: s.actionId, position: s.position } }, data: { status, result: { message } } });
        summary.push({ position: s.position, status, message });
        continue;
      }
      try {
        const step = planStepSchema.parse(substitute(s.data, results, ['content']));
        const out = await this.execute(user, step, meta, freeRows);
        results.set(s.position, out.fields);
        await this.prisma.agentActionStep.update({ where: { actionId_position: { actionId: s.actionId, position: s.position } }, data: { status: 'DONE', result: { message: out.message, link: out.link } } });
        summary.push({ position: s.position, status: 'DONE', message: out.message, link: out.link });
      } catch (err) {
        failed = true;
        const reason = messageOf(err).slice(0, 400);
        await this.prisma.agentActionStep.update({ where: { actionId_position: { actionId: s.actionId, position: s.position } }, data: { status: 'FAILED', error: `${label}: ${reason}` } });
        summary.push({ position: s.position, status: 'FAILED', message: `${label}: ${reason}` });
      }
    }
    if (freeRows.length > 0) await this.substitutions.notifyFreeLater(freeRows).catch(() => undefined);
    return { status: planStatus(summary), message: planSummary(summary) };
  }

  private async execute(user: AuthUser, step: PlanStep, meta: Meta, freeRows: unknown[] = []): Promise<StepResult> {
    const opts = { channel: meta.channel, ip: meta.ip };
    switch (step.kind) {
      case 'create_event': {
        const e = await this.events.create(user, this.eventInput(step), meta.ip, meta.channel);
        return {
          message: `Đã tạo sự kiện "${e.title}" (${vnDateTime(e.startAt)})`,
          link: this.sectionUrl(user, 'lich'),
          fields: {
            tieu_de: e.title,
            thoi_gian: `${vnDateTime(e.startAt)} – ${vnDateTime(e.endAt)}`,
            dia_diem: e.location ?? '',
            // Người nhận thông báo mở được: sự kiện toàn trường ở lịch công khai, còn lại ở mục Lịch trong cổng.
            lien_ket: e.audience === 'SCHOOL' ? `${this.webOrigin}/lich-su-kien` : 'mục Lịch trong cổng của bạn',
          },
        };
      }
      case 'send_announcement': {
        const a = await this.announcements.create(user, this.announcementInput(step), meta.ip, meta.channel);
        const scheduled = a.state === 'SCHEDULED';
        return {
          message: scheduled ? `Đã hẹn gửi thông báo "${a.title}" lúc ${vnDateTime(a.publishAt)}` : `Đã gửi thông báo "${a.title}"`,
          link: this.sectionUrl(user, 'thong-bao'),
          fields: { tieu_de: a.title },
        };
      }
      case 'create_task': {
        const t = await this.tasks.create(user, this.taskInput(step), opts);
        return {
          message: `Đã giao việc "${t.title}" cho ${t.assigneeCount} người, hạn ${vnDateTime(t.dueAt)}`,
          link: this.sectionUrl(user, 'cong-viec'),
          fields: { tieu_de: t.title, han: vnDateTime(t.dueAt) },
        };
      }
      case 'create_post_draft': {
        const p = await this.posts.createDraftWithMedia(user, this.draftInput(step), opts);
        return { message: `Đã tạo bài nháp "${p.title}"`, link: postManageUrl(this.webOrigin, p.id, user.roles), fields: { tieu_de: p.title, id: p.id } };
      }
      case 'submit_post': {
        const p = await this.posts.transition(user, step.postId, 'submit', {}, opts);
        return { message: `Đã gửi duyệt bài "${p.title}"`, link: postManageUrl(this.webOrigin, p.id, user.roles), fields: { tieu_de: p.title } };
      }
      case 'schedule_post': {
        const p = await this.posts.transition(user, step.postId, 'approve', { publishAt: new Date(step.publishAt) }, opts);
        return {
          message: `Đã duyệt bài "${p.title}", hẹn đăng lúc ${vnDateTime(step.publishAt)}`,
          link: postManageUrl(this.webOrigin, p.id, user.roles),
          fields: { tieu_de: p.title },
        };
      }
      case 'remind_task': {
        const r = await this.tasks.remind(user, step.taskId, opts, { message: step.message });
        return { message: `Đã nhắc ${r.reminded} người chưa xong việc`, link: this.sectionUrl(user, 'cong-viec'), fields: {} };
      }
      case 'record_absence': {
        const a = await this.substitutions.createAbsence(user, this.absenceInput(step), opts);
        return { message: `Đã ghi ${a.teacherName} nghỉ (${vnDay(a.fromDate)}–${vnDay(a.toDate)})`, link: this.sectionUrl(user, 'day-thay'), fields: {} };
      }
      case 'create_substitution': {
        // BGH đã thấy cảnh báo "đã khai bận" trên thẻ kế hoạch nên bấm Thực hiện là xác nhận.
        const [row] = await this.substitutions.create(user, { items: [this.substitutionItem(step)], confirmUnavailable: true }, { ...opts, deferStudentNotices: true });
        if (!row!.substituteTeacherId) freeRows.push(row);
        return {
          message: `Đã ghi ${vnDay(row!.date)} tiết ${row!.period} lớp ${row!.className}: ${row!.substituteTeacherName ? `${row!.substituteTeacherName} dạy thay` : 'tiết trống'}`,
          link: this.sectionUrl(user, 'day-thay'),
          fields: {},
        };
      }
      case 'share_to_social': {
        const draft = await this.social.draftWithCard(
          user,
          {
            source: { kind: 'POST', postId: step.postId },
            channels: step.channels,
            ...this.shareTexts(step),
            template: step.template,
            cardFields: { headline: step.headline, badge: step.badge, subline: step.subline },
            photoMediaIds: step.photoMediaIds ?? [],
          },
          meta.channel,
        );
        const sp = await this.social.schedule(user, draft.id, { publishAt: step.publishAt }, meta.ip, meta.channel);
        return {
          message: `Đã hẹn chia sẻ lên ${sp.targets.map((t) => (t.channel === 'FACEBOOK' ? 'Facebook' : 'Zalo (nhắc đăng tay)')).join(', ')} lúc ${vnDateTime(step.publishAt)}`,
          link: this.social.manageUrl(sp.id, user.roles),
          fields: { id: sp.id, thoi_gian: vnDateTime(step.publishAt) },
        };
      }
    }
  }

  private shareTexts(step: StepOf<'share_to_social'>) {
    return { facebookText: step.facebookText ?? null, zaloTitle: step.zaloTitle ?? null, zaloText: step.zaloText ?? null };
  }

  private absenceInput(step: StepOf<'record_absence'>) {
    return { teacherId: step.teacherId, fromDate: step.fromDate, toDate: step.toDate, session: step.session, reason: step.reason ?? null };
  }

  private substitutionItem(step: StepOf<'create_substitution'>) {
    return { date: step.date, period: step.period, classId: step.classId, substituteTeacherId: step.substituteTeacherId, reason: step.reason ?? null };
  }

  // ───────────── Chuyển dữ liệu bước → input của service ─────────────

  private eventInput(step: StepOf<'create_event'>) {
    const { kind: _kind, ...rest } = step;
    return createEventSchema.parse(rest);
  }

  private announcementInput(step: StepOf<'send_announcement'>) {
    const { kind: _kind, content, ...rest } = step;
    return createAnnouncementSchema.parse({ ...rest, content: textToHtml(content) });
  }

  private taskInput(step: StepOf<'create_task'>) {
    const { kind: _kind, assigneeIds, departmentIds, groups, ...rest } = step;
    return createTaskSchema.parse({ ...rest, assignees: { userIds: assigneeIds, departmentIds, groups } });
  }

  private draftInput(step: StepOf<'create_post_draft'>) {
    const { kind: _kind, ...draft } = step;
    return draft;
  }

  // Trang quản lý của mục `section` ở cổng đầu tiên của người dùng có mục đó; không có thì không kèm liên kết.
  private sectionUrl(user: AuthUser, section: string): string | null {
    const portal = portalsFor(user.roles).find((p) => portalSections(p).includes(section));
    return portal ? `${this.webOrigin}${PORTAL_INFO[portal].path}/${section}` : null;
  }
}

const vnDay = (d: string) => d.split('-').reverse().join('/');
