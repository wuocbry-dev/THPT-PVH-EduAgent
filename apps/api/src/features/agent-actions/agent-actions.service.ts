import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AgentActionDto, AgentActionStatus, AgentPlanStepDto, PlanStepKind, SensitiveTool } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import { PostsService, type DraftInput } from '../posts/posts.service.js';
import { SettingsService } from '../settings/settings.service.js';

export const ACTION_TTL_MS = 10 * 60 * 1000;

const TZ = 'Asia/Ho_Chi_Minh';
const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  });

// Tham số lưu trong agent_actions.args.
interface ActionArgs {
  postId: string;
  title: string;
  publishAt?: string;
  description: string;
  // Chỉ có với create_and_publish_post: nội dung bài sẽ được tạo khi người dùng xác nhận.
  draft?: NewPostInput;
  // Băm nội dung đề xuất; cùng người + cùng băm đang chờ thì không tạo thêm yêu cầu thứ hai.
  fingerprint?: string;
  // Bước 38: dữ liệu của thao tác không phải bài viết (vd. tác vụ định kỳ), do handler đã đăng ký đọc khi xác nhận.
  payload?: Record<string, unknown>;
}

type PostTool = Exclude<SensitiveTool, 'create_routine' | 'propose_plan' | 'schedule_social_post' | 'cancel_social_post'>;

export const PLAN_TOOL = 'propose_plan';

// Bước 39: kế hoạch nhiều bước. AgentPlansService đăng ký cách chạy (tránh phụ thuộc vòng). `run` chạy lần lượt các bước
// đã chọn, mỗi bước kiểm quyền lại qua service nghiệp vụ, dừng ở bước lỗi; trả trạng thái chung và tin kết quả.
export interface PlanRunner {
  run(user: AuthUser, actionId: bigint, meta: { channel: AuditChannel; ip?: string }): Promise<{ status: 'DONE' | 'FAILED'; message: string }>;
}

// Bước 38: feature khác (tác vụ định kỳ) tự đăng ký cách thực thi khi người dùng bấm Xác nhận, tránh phụ thuộc vòng.
// `execute` phải tự kiểm tra lại quyền và điều kiện (như mọi thao tác xác nhận khác).
export interface ActionHandler {
  execute(user: AuthUser, payload: Record<string, unknown>, meta: { channel: AuditChannel; ip?: string }): Promise<{ message: string }>;
}

// Cùng dữ liệu với đường lưu bài chung của PostsService (bước 30).
export type NewPostInput = DraftInput;

type ActionRow = Prisma.AgentActionGetPayload<object>;

export interface ProposeInput {
  tool: SensitiveTool;
  // Bắt buộc với mọi tool trừ create_and_publish_post.
  postId?: string;
  // Chỉ với create_and_publish_post; publishAt bỏ trống = đăng ngay.
  draft?: NewPostInput;
  // Bắt buộc với schedule_post và reschedule_post.
  publishAt?: Date;
}

// A08 – xác nhận 2 bước. Tool nhạy cảm của agent chỉ gọi `propose` (kiểm tra quyền + tạo bản ghi PENDING hết hạn
// sau 10 phút); thao tác chỉ chạy khi chính người ra lệnh bấm Xác nhận (`confirm`), trên Telegram hay web.
// Chuyển PENDING → CONFIRMED bằng cập nhật có điều kiện nên bấm lặp hoặc đồng thời chỉ chạy một lần.
@Injectable()
export class AgentActionsService {
  private readonly handlers = new Map<SensitiveTool, ActionHandler>();
  private planRunner?: PlanRunner;

  constructor(
    private readonly prisma: PrismaService,
    private readonly posts: PostsService,
    private readonly audit: AuditLogService,
    private readonly settings: SettingsService,
  ) {}

  // Bước 27: công tắc agent.sensitive_tools tắt thì không đề xuất và không xác nhận được thao tác nhạy cảm nào (kể cả yêu cầu đang chờ).
  async assertSensitiveEnabled(): Promise<void> {
    if ((await this.settings.effective('agent.sensitive_tools')) !== 'true') {
      throw new HttpException('Thao tác nhạy cảm của Trợ lý AI đang tạm tắt theo quyết định của quản trị hệ thống.', HttpStatus.LOCKED);
    }
  }

  registerHandler(tool: SensitiveTool, handler: ActionHandler): void {
    this.handlers.set(tool, handler);
  }

  registerPlanRunner(runner: PlanRunner): void {
    this.planRunner = runner;
  }

  // Bước 38: đề xuất một thao tác do handler đã đăng ký thực thi. Nơi gọi đã kiểm tra quyền và dữ liệu;
  // cùng người + cùng nội dung đang chờ thì trả lại yêu cầu cũ (không tạo thêm). Audit chỉ ghi `auditParams`.
  async proposeCustom(
    user: AuthUser,
    tool: SensitiveTool,
    input: { description: string; payload: Record<string, unknown>; auditParams: Record<string, unknown> },
    channel: AuditChannel,
  ): Promise<AgentActionDto & { duplicate?: boolean }> {
    await this.assertSensitiveEnabled();
    if (!this.handlers.has(tool)) throw new BadRequestException(`Tool không được hỗ trợ: ${tool}`);
    const fingerprint = createHash('sha256').update(JSON.stringify([tool, input.payload])).digest('hex');
    const pending = await this.prisma.agentAction.findMany({
      where: { userId: BigInt(user.id), toolName: tool, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    const same = pending.find((r) => (r.args as unknown as ActionArgs).fingerprint === fingerprint);
    if (same) return { ...toDto(same), duplicate: true };
    const args: ActionArgs = { postId: '', title: '', description: input.description, fingerprint, payload: input.payload };
    const row = await this.prisma.agentAction.create({
      data: {
        userId: BigInt(user.id),
        toolName: tool,
        args: args as unknown as Prisma.InputJsonObject,
        expiresAt: new Date(Date.now() + ACTION_TTL_MS),
      },
    });
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'agent_action.propose',
      targetType: 'agent_action',
      targetId: row.id.toString(),
      params: { tool, ...input.auditParams },
      ok: true,
    });
    return toDto(row);
  }

  // Kiểm tra quyền và trạng thái bài ngay lúc đề xuất để người dùng không phải xác nhận một việc chắc chắn lỗi.
  async propose(user: AuthUser, input: ProposeInput, channel: AuditChannel): Promise<AgentActionDto & { duplicate?: boolean }> {
    await this.assertSensitiveEnabled();
    if (input.tool === 'create_and_publish_post') return this.proposeNewPost(user, input, channel);
    if (input.tool === 'create_routine') throw new BadRequestException('Dùng proposeCustom cho tác vụ định kỳ');
    if (input.tool === PLAN_TOOL) throw new BadRequestException('Dùng AgentPlansService cho kế hoạch nhiều bước');
    if (!input.postId) throw new BadRequestException('Thiếu mã bài viết');
    const needsTime = input.tool === 'schedule_post' || input.tool === 'reschedule_post';
    if (needsTime && !input.publishAt) throw new BadRequestException('Cần chọn thời điểm đăng bài');
    const publishAt = needsTime ? input.publishAt : undefined;

    const preview = await this.posts.previewTransition(
      user,
      input.postId,
      input.tool === 'reschedule_post' ? 'reschedule' : input.tool === 'unpublish_post' ? 'unpublish' : 'approve',
      { publishAt },
    );
    const args: ActionArgs = {
      postId: preview.id,
      title: preview.title,
      publishAt: publishAt?.toISOString(),
      description: describe(input.tool as Exclude<PostTool, 'create_and_publish_post'>, preview.title, publishAt),
    };
    const row = await this.prisma.agentAction.create({
      data: {
        userId: BigInt(user.id),
        toolName: input.tool,
        args: args as unknown as Prisma.InputJsonObject,
        expiresAt: new Date(Date.now() + ACTION_TTL_MS),
      },
    });
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'agent_action.propose',
      targetType: 'agent_action',
      targetId: row.id.toString(),
      params: { tool: input.tool, ...args },
      ok: true,
    });
    return toDto(row);
  }

  // "Viết bài và đăng": MỘT yêu cầu duy nhất. Bài chưa được tạo; chỉ khi người dùng bấm Xác nhận hệ thống mới tạo bài
  // rồi đăng/hẹn giờ (kiểm tra lại quyền lúc đó). Cần cả quyền soạn, duyệt và đăng; thiếu thì từ chối ngay.
  private async proposeNewPost(user: AuthUser, input: ProposeInput, channel: AuditChannel) {
    const draft = input.draft;
    if (!draft) throw new BadRequestException('Thiếu nội dung bài viết');
    assertPermission(user, 'post:create');
    assertPermission(user, 'post:approve');
    assertPermission(user, 'post:schedule');
    if (input.publishAt && input.publishAt.getTime() <= Date.now()) {
      throw new BadRequestException('Giờ hẹn đăng phải ở tương lai');
    }
    const preview = await this.posts.previewNewPost(user, draft);

    const fingerprint = createHash('sha256')
      .update(JSON.stringify([draft, input.publishAt?.toISOString() ?? null]))
      .digest('hex');
    const pending = await this.prisma.agentAction.findMany({
      where: { userId: BigInt(user.id), toolName: input.tool, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    const same = pending.find((r) => (r.args as unknown as ActionArgs).fingerprint === fingerprint);
    if (same) return { ...toDto(same), duplicate: true };

    const args: ActionArgs = {
      postId: '',
      title: preview.title,
      publishAt: input.publishAt?.toISOString(),
      description: describeNewPost(preview, input.publishAt),
      draft,
      fingerprint,
    };
    const row = await this.prisma.agentAction.create({
      data: {
        userId: BigInt(user.id),
        toolName: input.tool,
        args: args as unknown as Prisma.InputJsonObject,
        expiresAt: new Date(Date.now() + ACTION_TTL_MS),
      },
    });
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'agent_action.propose',
      targetType: 'agent_action',
      targetId: row.id.toString(),
      params: {
        tool: input.tool,
        title: preview.title,
        publishAt: args.publishAt,
        images: preview.images,
        videos: preview.videos,
        attachments: preview.attachments,
      },
      ok: true,
    });
    return toDto(row);
  }

  // Các hành động còn chờ (chưa hết hạn) của người dùng; web dùng để dựng lại thẻ xác nhận.
  async listPending(user: AuthUser): Promise<AgentActionDto[]> {
    const rows = await this.prisma.agentAction.findMany({
      where: { userId: BigInt(user.id), status: 'PENDING', expiresAt: { gt: new Date() } },
      orderBy: { id: 'asc' },
    });
    return Promise.all(rows.map((r) => this.dto(r)));
  }

  async get(user: AuthUser, id: string): Promise<AgentActionDto> {
    return this.dto(await this.findOwned(user, id));
  }

  // Bước 39: bỏ chọn/chọn lại một bước của kế hoạch (nút ☑/☐ trên Telegram). Chỉ khi kế hoạch còn PENDING và chưa hết hạn;
  // từ lúc bắt đầu chạy (RUNNING) thì không đổi được nữa (điều kiện nằm ngay trong câu lệnh cập nhật).
  async toggleStep(user: AuthUser, id: string, position: number, channel: AuditChannel): Promise<AgentActionDto> {
    await this.assertSensitiveEnabled();
    const action = await this.findOwned(user, id, channel);
    if (action.toolName !== PLAN_TOOL) throw new BadRequestException('Yêu cầu này không phải kế hoạch nhiều bước');
    const step = await this.prisma.agentActionStep.findUnique({ where: { actionId_position: { actionId: action.id, position } } });
    if (!step) throw new NotFoundException('Không có bước này trong kế hoạch');
    const { count } = await this.prisma.agentActionStep.updateMany({
      where: { actionId: action.id, position, selected: step.selected, action: { status: 'PENDING', expiresAt: { gt: new Date() } } },
      data: { selected: !step.selected },
    });
    if (count === 0) {
      const now = await this.prisma.agentAction.findUniqueOrThrow({ where: { id: action.id } });
      if (now.status !== 'PENDING' || now.expiresAt <= new Date()) throw new ConflictException(staleText(now.status, now.expiresAt));
    }
    return this.dto(await this.prisma.agentAction.findUniqueOrThrow({ where: { id: action.id } }));
  }

  // Bấm Xác nhận: đúng người tạo, chưa hết hạn, chưa xử lý; kiểm tra lại quyền rồi thực thi qua PostsService.
  // Kế hoạch (bước 39): `selected` = các bước được chọn lúc bấm Thực hiện (web); bỏ trống = theo lựa chọn đã lưu (Telegram).
  async confirm(user: AuthUser, id: string, channel: AuditChannel, ip?: string, selected?: number[]): Promise<AgentActionDto> {
    await this.assertSensitiveEnabled();
    const action = await this.findOwned(user, id, channel);
    if (action.toolName === PLAN_TOOL) return this.confirmPlan(user, action, channel, ip, selected);
    const claimed = await this.prisma.agentAction.updateMany({
      where: { id: action.id, status: 'PENDING', expiresAt: { gt: new Date() } },
      data: { status: 'CONFIRMED', confirmedAt: new Date() },
    });
    if (claimed.count === 0) return this.rejectStale(user, action.id, 'confirm', channel);

    const args = action.args as unknown as ActionArgs;
    const tool = action.toolName as SensitiveTool;
    const handler = this.handlers.get(tool);
    if (handler) {
      try {
        const done = await handler.execute(user, args.payload ?? {}, { channel, ip });
        return await this.finish(user, action.id, 'DONE', { ok: true, message: done.message }, channel);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return this.finish(user, action.id, 'FAILED', { ok: false, message }, channel, message);
      }
    }
    try {
      const post = await this.execute(user, tool as PostTool, args, channel, ip);
      const result = {
        ok: true,
        postId: post.id,
        postSlug: post.slug,
        status: post.status,
        message: doneMessage(tool as PostTool, post.status, args),
      };
      return await this.finish(user, action.id, 'DONE', result, channel);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.finish(user, action.id, 'FAILED', { ok: false, message }, channel, message);
    }
  }

  // Kế hoạch: PENDING → RUNNING bằng cập nhật có điều kiện TRƯỚC khi chạy; bấm hai lần hoặc cùng lúc trên web và Telegram
  // thì lần sau nhận trạng thái "đang chạy/đã chạy", không chạy lại. Lựa chọn bước chốt ngay sau khi giành được quyền chạy.
  private async confirmPlan(
    user: AuthUser,
    action: ActionRow,
    channel: AuditChannel,
    ip: string | undefined,
    selected: number[] | undefined,
  ): Promise<AgentActionDto> {
    if (!this.planRunner) throw new BadRequestException('Chưa hỗ trợ kế hoạch nhiều bước');
    const steps = await this.prisma.agentActionStep.findMany({ where: { actionId: action.id }, select: { position: true, selected: true } });
    const chosen = selected ? new Set(selected) : new Set(steps.filter((s) => s.selected).map((s) => s.position));
    if (selected && selected.some((p) => !steps.some((s) => s.position === p))) throw new BadRequestException('Có bước không thuộc kế hoạch');
    const pendingNow = action.status === 'PENDING' && action.expiresAt > new Date();
    if (pendingNow && chosen.size === 0) throw new BadRequestException('Chưa chọn bước nào để thực hiện');

    const claimed = await this.prisma.agentAction.updateMany({
      where: { id: action.id, status: 'PENDING', expiresAt: { gt: new Date() } },
      data: { status: 'RUNNING', confirmedAt: new Date() },
    });
    if (claimed.count === 0) return this.rejectStale(user, action.id, 'confirm', channel);
    if (selected) {
      await this.prisma.$transaction([
        this.prisma.agentActionStep.updateMany({ where: { actionId: action.id, position: { in: [...chosen] } }, data: { selected: true } }),
        this.prisma.agentActionStep.updateMany({ where: { actionId: action.id, position: { notIn: [...chosen] } }, data: { selected: false } }),
      ]);
    }
    let outcome: { status: 'DONE' | 'FAILED'; message: string };
    try {
      outcome = await this.planRunner.run(user, action.id, { channel, ip });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      outcome = { status: 'FAILED', message };
    }
    const row = await this.prisma.agentAction.update({
      where: { id: action.id },
      data: { status: outcome.status, result: { ok: outcome.status === 'DONE', message: outcome.message } },
    });
    const kinds = await this.prisma.agentActionStep.findMany({ where: { actionId: action.id }, select: { kind: true, status: true } });
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'agent_action.plan_confirm',
      targetType: 'agent_action',
      targetId: action.id.toString(),
      params: {
        steps: kinds.length,
        kinds: kinds.map((k) => k.kind),
        done: kinds.filter((k) => k.status === 'DONE').length,
        failed: kinds.filter((k) => k.status === 'FAILED').length,
        skipped: kinds.filter((k) => k.status === 'SKIPPED' || k.status === 'NOT_RUN').length,
      },
      ok: outcome.status === 'DONE',
      error: outcome.status === 'DONE' ? undefined : 'Kế hoạch dừng giữa chừng',
    });
    return this.dto(row);
  }

  async cancel(user: AuthUser, id: string, channel: AuditChannel): Promise<AgentActionDto> {
    const action = await this.findOwned(user, id, channel);
    const cancelled = await this.prisma.agentAction.updateMany({
      where: { id: action.id, status: 'PENDING', expiresAt: { gt: new Date() } },
      data: { status: 'CANCELLED' },
    });
    if (cancelled.count === 0) return this.rejectStale(user, action.id, 'cancel', channel);
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'agent_action.cancel',
      targetType: 'agent_action',
      targetId: action.id.toString(),
      ok: true,
    });
    return this.dto(await this.prisma.agentAction.findUniqueOrThrow({ where: { id: action.id } }));
  }

  // Job định kỳ: chuyển các hành động quá hạn mà chưa xử lý sang EXPIRED. Trả về số hành động đã chuyển.
  async expireDue(now = new Date()): Promise<number> {
    const due = await this.prisma.agentAction.findMany({
      where: { status: 'PENDING', expiresAt: { lte: now } },
      select: { id: true, userId: true, toolName: true },
    });
    let expired = 0;
    for (const a of due) {
      const { count } = await this.prisma.agentAction.updateMany({
        where: { id: a.id, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      if (count === 0) continue;
      expired++;
      await this.audit.record({
        userId: a.userId.toString(),
        channel: 'scheduler',
        action: 'agent_action.expire',
        targetType: 'agent_action',
        targetId: a.id.toString(),
        params: { tool: a.toolName },
        ok: true,
      });
    }
    return expired;
  }

  // Người khác (hoặc id không tồn tại) đều nhận 404 để không lộ hành động của người khác.
  private async findOwned(user: AuthUser, id: string, channel: AuditChannel = 'web'): Promise<ActionRow> {
    const action = await this.prisma.agentAction.findUnique({ where: { id: parseId(id) } });
    if (!action || action.userId.toString() !== user.id) {
      if (action) {
        await this.audit.record({
          userId: user.id,
          channel,
          action: 'agent_action.denied',
          targetType: 'agent_action',
          targetId: action.id.toString(),
          ok: false,
          error: 'Không phải người tạo hành động',
        });
      }
      throw new NotFoundException('Không tìm thấy yêu cầu cần xác nhận');
    }
    return action;
  }

  // Đã xử lý / hết hạn: không thực thi, ghi audit thất bại và trả trạng thái hiện tại.
  private async rejectStale(
    user: AuthUser,
    id: bigint,
    what: 'confirm' | 'cancel',
    channel: AuditChannel,
  ): Promise<AgentActionDto> {
    let action = await this.prisma.agentAction.findUniqueOrThrow({ where: { id } });
    if (action.status === 'PENDING' && action.expiresAt <= new Date()) {
      await this.prisma.agentAction.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
      action = await this.prisma.agentAction.findUniqueOrThrow({ where: { id } });
    }
    await this.audit.record({
      userId: user.id,
      channel,
      action: `agent_action.${what}`,
      targetType: 'agent_action',
      targetId: id.toString(),
      params: { status: action.status },
      ok: false,
      error: staleText(action.status, action.expiresAt),
    });
    return this.dto(action);
  }

  // DTO kèm các bước nếu là kế hoạch.
  async dto(row: ActionRow): Promise<AgentActionDto> {
    const base = toDto(row);
    if (row.toolName !== PLAN_TOOL) return base;
    const steps = await this.prisma.agentActionStep.findMany({ where: { actionId: row.id }, orderBy: { position: 'asc' } });
    return { ...base, steps: steps.map(toStepDto) };
  }

  private execute(user: AuthUser, tool: PostTool, args: ActionArgs, channel: AuditChannel, ip?: string) {
    const meta = { channel, ip };
    const publishAt = args.publishAt ? new Date(args.publishAt) : undefined;
    switch (tool) {
      case 'approve_post':
        return this.posts.transition(user, args.postId, 'approve', {}, meta);
      case 'schedule_post':
        return this.posts.transition(user, args.postId, 'approve', { publishAt }, meta);
      case 'reschedule_post':
        return this.posts.transition(user, args.postId, 'reschedule', { publishAt }, meta);
      case 'unpublish_post':
        return this.posts.transition(user, args.postId, 'unpublish', {}, meta);
      case 'create_and_publish_post':
        return this.createAndPublish(user, args, publishAt, meta);
      default:
        throw new ForbiddenException(`Tool không được hỗ trợ: ${String(tool)}`);
    }
  }

  // Tạo bài rồi gửi duyệt và duyệt/hẹn giờ bằng đúng các thao tác của PostsService (mỗi bước tự kiểm tra quyền và ghi
  // audit). Nếu một bước sau khi tạo bị lỗi thì bài vẫn còn ở trạng thái nháp/chờ duyệt và thông báo nói rõ.
  private async createAndPublish(
    user: AuthUser,
    args: ActionArgs,
    publishAt: Date | undefined,
    meta: { channel: AuditChannel; ip?: string },
  ) {
    if (!args.draft) throw new BadRequestException('Thiếu nội dung bài viết');
    const draft = await this.posts.createDraftWithMedia(user, args.draft, meta);
    try {
      await this.posts.transition(user, draft.id, 'submit', {}, meta);
      return await this.posts.transition(user, draft.id, 'approve', { publishAt }, meta);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Đã lưu bài "${args.title}" nhưng chưa đăng được: ${reason}`);
    }
  }

  private async finish(
    user: AuthUser,
    id: bigint,
    status: Extract<AgentActionStatus, 'DONE' | 'FAILED'>,
    result: Prisma.InputJsonObject,
    channel: AuditChannel,
    error?: string,
  ): Promise<AgentActionDto> {
    const row = await this.prisma.agentAction.update({ where: { id }, data: { status, result } });
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'agent_action.confirm',
      targetType: 'agent_action',
      targetId: id.toString(),
      params: { tool: row.toolName, status },
      ok: status === 'DONE',
      error,
    });
    return this.dto(row);
  }
}

function staleText(status: AgentActionStatus, expiresAt: Date): string {
  if (status === 'RUNNING') return 'Kế hoạch đang chạy, không thực hiện lại';
  if (status === 'EXPIRED' || (status === 'PENDING' && expiresAt <= new Date())) return 'Yêu cầu đã hết hạn';
  if (status === 'DONE' || status === 'FAILED') return `Yêu cầu đã được thực hiện trước đó (${status}), không thực hiện lại`;
  return `Yêu cầu đã được xử lý (${status})`;
}

function toStepDto(s: Prisma.AgentActionStepGetPayload<object>): AgentPlanStepDto {
  const result = s.result as { message?: string; link?: string | null } | null;
  return {
    position: s.position,
    kind: s.kind as PlanStepKind,
    description: s.description,
    selected: s.selected,
    status: s.status,
    resultMessage: s.error ?? result?.message ?? null,
    link: result?.link ?? null,
  };
}

function describe(tool: Exclude<PostTool, 'create_and_publish_post'>, title: string, publishAt?: Date): string {
  const at = publishAt ? formatTime(publishAt.toISOString()) : '';
  switch (tool) {
    case 'approve_post':
      return `Duyệt và đăng ngay bài "${title}"`;
    case 'schedule_post':
      return `Duyệt bài "${title}" và hẹn đăng lúc ${at}`;
    case 'reschedule_post':
      return `Dời lịch đăng bài "${title}" sang ${at}`;
    case 'unpublish_post':
      return `Gỡ bài "${title}" khỏi website`;
  }
}

// Nội dung để người dùng soát trước khi bấm Xác nhận: tiêu đề, tóm tắt, số ảnh/video, chuyên mục, giờ đăng.
function describeNewPost(
  p: { title: string; summary: string; categoryName: string | null; images: number; videos: number; attachments: number },
  publishAt?: Date,
): string {
  const files = [
    p.images ? `${p.images} ảnh` : '',
    p.videos ? `${p.videos} video` : '',
    p.attachments ? `${p.attachments} tệp đính kèm` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return [
    `Tạo bài "${p.title}" và ${publishAt ? `hẹn đăng lúc ${formatTime(publishAt.toISOString())}` : 'ĐĂNG NGAY lên website'}`,
    `• Tóm tắt: ${p.summary || '(chưa có)'}`,
    `• Đính kèm: ${files || 'không có ảnh/video'}`,
    `• Chuyên mục: ${p.categoryName ?? 'chưa phân loại'}`,
  ].join('\n');
}

function doneMessage(tool: PostTool, status: string, args: ActionArgs): string {
  switch (tool) {
    case 'create_and_publish_post':
      return args.publishAt
        ? `Đã tạo bài "${args.title}" và hẹn đăng lúc ${formatTime(args.publishAt)}`
        : `Đã tạo và đăng bài "${args.title}"`;
    case 'approve_post':
      return `Đã đăng bài "${args.title}"`;
    case 'schedule_post':
      return `Đã duyệt bài "${args.title}", hẹn đăng lúc ${formatTime(args.publishAt!)}`;
    case 'reschedule_post':
      return `Đã dời lịch đăng bài "${args.title}" sang ${formatTime(args.publishAt!)}`;
    case 'unpublish_post':
      return `Đã gỡ bài "${args.title}" (trạng thái ${status})`;
  }
}

export function toDto(row: ActionRow): AgentActionDto {
  const args = row.args as unknown as ActionArgs;
  const result = row.result as { message?: string; postSlug?: string; status?: string } | null;
  return {
    id: row.id.toString(),
    toolName: row.toolName as SensitiveTool,
    description: args.description,
    status: row.status,
    expiresAt: row.expiresAt.toISOString(),
    resultMessage: result?.message ?? null,
    resultSlug: result?.status === 'PUBLISHED' ? (result.postSlug ?? null) : null,
  };
}
