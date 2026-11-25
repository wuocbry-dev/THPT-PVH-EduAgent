import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  TASK_GROUP_NAMES,
  TASK_GROUPS,
  TASK_MAX_ASSIGNEES,
  TASK_REMIND_MESSAGE_MAX,
  type PrivateFileUrlDto,
  type SettableTaskStatus,
  type TaskAssigneeDto,
  type TaskAssigneeGroupsDto,
  type TaskAssigneeRowDto,
  type TaskCommentDto,
  type TaskDto,
  type TaskGroup,
  type TaskProgressDto,
  type TaskSubmissionDto,
  type TaskThreadDto,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import { defang } from '../../common/utils/defang.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { stripHtml } from '../../common/utils/sanitize-content.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import {
  AuditLogService,
  type AuditChannel,
} from '../audit-log/audit-log.service.js';
import { NotificationsService, vnDayMark } from '../notifications/notifications.service.js';
import { activeTeacherProfileWhere, activeTeacherWhere } from '../academic/teacher.js';
import { PrivateFilesService, toPrivateFileDto } from '../private-files/private-files.service.js';
import type {
  AssigneeSelection,
  CommentInput,
  CreateTaskInput,
  ListTasksQuery,
  SubmitInput,
  UpdateTaskInput,
} from './dto/tasks.dto.js';
import { aggregateStatus, type AssigneeState } from './task-rules.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_SEC = 24 * 60 * 60;
const MAX_LIST = 200;
const COMMENTS_PER_HOUR = 60;
const SUBMISSIONS_PER_HOUR = 30;

const WITH_USERS = {
  assignee: { select: { fullName: true } },
  creator: { select: { fullName: true } },
} satisfies Prisma.TaskInclude;

type TaskRow = Prisma.TaskGetPayload<{ include: typeof WITH_USERS }>;

// Người nhận còn tính vào mẫu số (đồng bộ với `counted` ở task-rules.ts).
const COUNTED: Prisma.TaskAssigneeWhereInput = { removedAt: null, user: { status: 'ACTIVE' } };
const ASSIGNEE_STATE = {
  status: true,
  completedAt: true,
  removedAt: true,
  user: { select: { status: true } },
} satisfies Prisma.TaskAssigneeSelect;

export type DeadlineItem = TaskDto;

export interface ActionMeta {
  ip?: string;
  channel?: AuditChannel;
}

// Bước 39 – tiến độ một việc cho người giao (tool `task_progress`, bản tin tuần). Chỉ số lượng và tên tổ; tên người chưa
// xong chỉ có khi người xem là người giao việc đó (`own`). Không bao giờ có bài nộp hay nội dung trao đổi.
export interface TaskFollowUp {
  id: string;
  title: string;
  dueAt: string;
  overdue: boolean;
  own: boolean;
  total: number;
  done: number;
  byDepartment: { name: string; total: number; done: number }[];
  pendingNames?: string[];
  remindedToday: boolean;
}

const NO_DEPARTMENT = 'Chưa thuộc tổ';
const FOLLOW_UP_MAX = 30;
const PENDING_NAMES_MAX = 50;

const fmt = (d: Date) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
const stateOf = (a: { status: SettableTaskStatus; completedAt: Date | null; removedAt: Date | null; user: { status: string } }): AssigneeState => ({
  status: a.status,
  completedAt: a.completedAt,
  removedAt: a.removedAt,
  locked: a.user.status !== 'ACTIVE',
});

// F14 – công việc và hạn chót. Quyền: task:assign (giao/sửa/xóa việc, xem bài nộp), task:read:all (xem mọi việc và tiến độ),
// task:read:own (chỉ việc mình được giao). Bước 37: một việc giao cho nhiều người (task_assignees), mỗi người có trạng thái
// riêng, nộp kết quả (tệp ở kho riêng tư) và trao đổi với người giao trong luồng riêng.
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly files: PrivateFilesService,
    private readonly limits: RateLimitService,
  ) {}

  // A04: việc chưa xong sắp đến hạn hoặc đã quá hạn. Người chỉ có task:read:own thấy phần việc chưa xong của mình.
  async listDeadlines(
    user: AuthUser,
    withinHours: number,
  ): Promise<DeadlineItem[]> {
    const scope = this.readScope(user);
    const tasks = await this.prisma.task.findMany({
      where: {
        dueAt: { lte: new Date(Date.now() + withinHours * HOUR_MS) },
        ...(scope === 'all'
          ? { status: { not: 'DONE' } }
          : { assignees: { some: { userId: BigInt(user.id), removedAt: null, status: { not: 'DONE' } } } }),
      },
      include: WITH_USERS,
      orderBy: { dueAt: 'asc' },
    });
    return this.toDtos(tasks, user);
  }

  async list(user: AuthUser, query: ListTasksQuery): Promise<TaskDto[]> {
    const scope = this.readScope(user);
    const now = new Date();
    const where: Prisma.TaskWhereInput = {
      dueAt: {
        gte: query.dueFrom ? new Date(query.dueFrom) : undefined,
        lte: query.dueTo ? new Date(query.dueTo) : undefined,
      },
    };
    if (scope === 'all') {
      if (query.assigneeId) where.assignees = { some: { userId: parseId(query.assigneeId), removedAt: null } };
      if (query.status === 'OVERDUE') {
        where.status = { not: 'DONE' };
        where.dueAt = { ...(where.dueAt as object), lt: now };
      } else if (query.status) {
        where.status = query.status;
      }
    } else {
      // Người chỉ có task:read:own luôn bị ép về việc của mình, lọc theo trạng thái riêng của mình.
      const mine: Prisma.TaskAssigneeWhereInput = { userId: BigInt(user.id), removedAt: null };
      if (query.status === 'OVERDUE') {
        mine.status = { not: 'DONE' };
        where.dueAt = { ...(where.dueAt as object), lt: now };
      } else if (query.status) {
        mine.status = query.status;
      }
      where.assignees = { some: mine };
    }
    const tasks = await this.prisma.task.findMany({
      where,
      include: WITH_USERS,
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: MAX_LIST,
    });
    return this.toDtos(tasks, user);
  }

  async get(user: AuthUser, id: string): Promise<TaskDto> {
    const scope = this.readScope(user);
    const task = await this.findOrThrow(id);
    if (scope === 'own' && !(await this.activeAssignee(task.id, user.id))) {
      throw new ForbiddenException('Bạn không được xem công việc của người khác');
    }
    return (await this.toDtos([task], user))[0];
  }

  // Nhân sự có thể được giao việc (không gồm học sinh).
  async listAssignees(user: AuthUser): Promise<TaskAssigneeDto[]> {
    this.assertCanSeeProgress(user);
    const users = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        roles: { some: { role: { code: { not: 'STUDENT' } } } },
      },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
    return users.map((u) => ({ id: u.id.toString(), fullName: u.fullName }));
  }

  // Bước 37: tổ chuyên môn và nhóm có sẵn để giao một lần cho nhiều người (kèm số người đang hoạt động).
  async assigneeGroups(user: AuthUser): Promise<TaskAssigneeGroupsDto> {
    assertPermission(user, 'task:assign');
    const departments = await this.prisma.department.findMany({
      select: {
        id: true,
        name: true,
        _count: { select: { teachers: { where: { user: { status: 'ACTIVE' } } } } },
      },
      orderBy: { name: 'asc' },
    });
    const groups = await Promise.all(
      TASK_GROUPS.map(async (code) => ({ code, name: TASK_GROUP_NAMES[code], members: (await this.groupMembers(code)).length })),
    );
    return {
      departments: departments.map((d) => ({ id: d.id.toString(), name: d.name, members: d._count.teachers })),
      groups,
    };
  }

  async create(
    user: AuthUser,
    input: CreateTaskInput,
    meta: ActionMeta = {},
  ): Promise<TaskDto> {
    assertPermission(user, 'task:assign');
    const selection: AssigneeSelection = {
      ...input.assignees,
      userIds: [...(input.assigneeId ? [input.assigneeId] : []), ...(input.assignees?.userIds ?? [])],
    };
    const people = await this.resolveSelection(selection);
    const first = input.assigneeId ? BigInt(input.assigneeId) : people[0];
    const task = await this.prisma.$transaction(async (tx) => {
      // Trigger CSDL thêm người nhận đầu tiên (tasks.assignee_id); thêm những người còn lại.
      const created = await tx.task.create({
        data: {
          title: stripHtml(input.title),
          description: input.description ? stripHtml(input.description) : null,
          assigneeId: first,
          createdBy: BigInt(user.id),
          priority: input.priority,
          dueAt: input.dueAt,
        },
        include: WITH_USERS,
      });
      await tx.taskAssignee.createMany({
        data: people.map((userId) => ({ taskId: created.id, userId })),
        skipDuplicates: true,
      });
      return created;
    });
    await this.record(user, 'create', task, meta, {
      title: task.title,
      assigneeId: people.length === 1 ? first.toString() : undefined,
      assignees: people.length,
      departments: input.assignees?.departmentIds?.length || undefined,
      groups: input.assignees?.groups,
      dueAt: input.dueAt.toISOString(),
    });
    await this.notifications.notify(
      people
        .filter((p) => p.toString() !== user.id)
        .map((userId) => ({ userId, title: 'Bạn được giao việc mới', body: `Việc "${task.title}", hạn ${fmt(task.dueAt)}.` })),
      'web',
      { category: 'task_assigned', ref: { type: 'task', id: task.id } },
    );
    return (await this.toDtos([task], user))[0];
  }

  // Sửa nội dung, đổi người phụ trách hoặc đổi hạn: chỉ người có task:assign.
  async update(
    user: AuthUser,
    id: string,
    input: UpdateTaskInput,
    meta: ActionMeta = {},
  ): Promise<TaskDto> {
    assertPermission(user, 'task:assign');
    const existing = await this.findOrThrow(id);
    const data: Prisma.TaskUncheckedUpdateInput = {};
    if (input.title !== undefined) data.title = stripHtml(input.title);
    if (input.description !== undefined) {
      data.description = input.description ? stripHtml(input.description) : null;
    }
    if (input.priority !== undefined) data.priority = input.priority;
    if (input.dueAt !== undefined) {
      data.dueAt = input.dueAt;
      // Đổi hạn: việc đã bị đánh OVERDUE mà hạn mới còn ở tương lai thì mở lại (theo trạng thái người nhận), và bộ lập
      // lịch (A06) được nhắc lại cho hạn mới nên xóa các mốc nhắc cũ.
      if (existing.status === 'OVERDUE' && input.dueAt.getTime() > Date.now()) {
        data.status = aggregateStatus(await this.states(existing.id), 'TODO').status;
      }
    }
    let replace: { from: bigint; to: bigint } | null = null;
    if (input.assigneeId !== undefined) {
      const to = await this.activeAssigneeOrThrow(input.assigneeId);
      const live = await this.prisma.taskAssignee.findMany({ where: { taskId: existing.id, removedAt: null } });
      if (live.length > 1) {
        throw new BadRequestException('Việc có nhiều người nhận: thêm hoặc gỡ người nhận ở trang tiến độ của việc');
      }
      if (to !== existing.assigneeId) {
        replace = { from: live[0]?.userId ?? existing.assigneeId, to };
        data.assigneeId = to;
      }
    }
    const task = await this.prisma.$transaction(async (tx) => {
      // Chỉ xóa mốc nhắc của đúng công việc này, và chỉ khi hạn chót thật sự đổi.
      if (input.dueAt !== undefined && input.dueAt.getTime() !== existing.dueAt.getTime()) {
        await tx.taskReminder.deleteMany({ where: { taskId: existing.id } });
      }
      if (replace) {
        // Người cũ được đánh dấu đã gỡ (giữ bài nộp, bình luận); người mới bắt đầu từ TODO.
        await tx.taskAssignee.updateMany({
          where: { taskId: existing.id, userId: replace.from, removedAt: null },
          data: { removedAt: new Date(), removedBy: BigInt(user.id) },
        });
        await tx.taskAssignee.upsert({
          where: { taskId_userId: { taskId: existing.id, userId: replace.to } },
          create: { taskId: existing.id, userId: replace.to },
          update: { removedAt: null, removedBy: null, status: 'TODO', completedAt: null },
        });
        const agg = aggregateStatus(await this.states(existing.id, tx), existing.status);
        data.status = existing.status === 'OVERDUE' && agg.status !== 'DONE' ? 'OVERDUE' : agg.status;
        data.completedAt = agg.completedAt;
      }
      return tx.task.update({
        where: { id: existing.id },
        data,
        include: WITH_USERS,
      });
    });
    await this.record(user, 'update', task, meta, {
      fields: Object.keys(input),
      dueAt:
        input.dueAt === undefined
          ? undefined
          : { from: existing.dueAt.toISOString(), to: input.dueAt.toISOString() },
    });
    return (await this.toDtos([task], user))[0];
  }

  // Đổi trạng thái:
  //   - người nhận đổi trạng thái phần việc của mình (kèm ghi chú);
  //   - người giao (task:assign) đổi cho một người nhận (`userId`), hoặc không chỉ ai thì đổi cho mọi người nhận còn tính
  //     (đóng/mở lại cả việc). DONE ghi completed_at. Trạng thái chung của việc tính lại từ người nhận.
  async setStatus(
    user: AuthUser,
    id: string,
    status: SettableTaskStatus,
    meta: ActionMeta = {},
    opts: { userId?: string; note?: string | null } = {},
  ): Promise<TaskDto> {
    // Người không thể có việc (không có quyền xem việc nào) bị chặn trước khi đọc, không dò được id.
    if (!can(user, 'task:assign')) this.readScope(user);
    if (opts.userId && opts.userId !== user.id) assertPermission(user, 'task:assign');
    const existing = await this.findOrThrow(id);
    const self = await this.activeAssignee(existing.id, opts.userId ?? user.id);
    let targets: bigint[];
    if (opts.userId) {
      if (!self) throw new NotFoundException('Người này không có trong danh sách nhận việc');
      targets = [self.id];
    } else if (self) {
      targets = [self.id];
    } else if (can(user, 'task:assign')) {
      targets = (await this.prisma.taskAssignee.findMany({ where: { taskId: existing.id, ...COUNTED }, select: { id: true } })).map((a) => a.id);
    } else {
      throw new ForbiddenException(
        'Chỉ người được giao hoặc người có quyền giao việc mới đổi được trạng thái công việc này',
      );
    }
    const note = opts.note === undefined ? undefined : opts.note ? stripHtml(opts.note).trim() || null : null;
    const task = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.taskAssignee.updateMany({
        where: { id: { in: targets }, status: { not: status } },
        // Chuyển sang DONE thì ghi thời điểm hoàn thành; mở lại việc thì xóa.
        data: { status, completedAt: status === 'DONE' ? now : null },
      });
      if (note !== undefined && targets.length === 1) {
        await tx.taskAssignee.update({ where: { id: targets[0] }, data: { note } });
      }
      const agg = aggregateStatus(await this.states(existing.id, tx), existing.status);
      return tx.task.update({
        where: { id: existing.id },
        data: { status: agg.status, completedAt: agg.completedAt },
        include: WITH_USERS,
      });
    });
    await this.record(user, 'update_status', task, meta, {
      from: existing.status,
      to: status,
      assignees: targets.length,
      ...(opts.userId ? { userId: opts.userId } : {}),
    });
    return (await this.toDtos([task], user))[0];
  }

  async remove(
    user: AuthUser,
    id: string,
    meta: ActionMeta = {},
  ): Promise<void> {
    assertPermission(user, 'task:assign');
    const existing = await this.findOrThrow(id);
    const fileIds = (
      await this.prisma.taskSubmissionFile.findMany({ where: { submission: { taskId: existing.id } }, select: { fileId: true } })
    ).map((f) => f.fileId);
    await this.prisma.task.delete({ where: { id: existing.id } });
    // Tệp của bài nộp nằm ở kho riêng tư: xoá luôn object, không để mồ côi.
    await this.files.purge(fileIds);
    await this.record(user, 'delete', existing, meta, { title: existing.title, files: fileIds.length || undefined });
  }

  // ───────────── Bước 37: người nhận, tiến độ, nhắc ─────────────

  // Tiến độ từng người nhận: người giao và người xem mọi việc (task:read:all).
  async progress(user: AuthUser, id: string): Promise<TaskProgressDto> {
    this.assertCanSeeProgress(user);
    const task = await this.findOrThrow(id);
    const rows = await this.prisma.taskAssignee.findMany({
      where: { taskId: task.id },
      include: {
        user: { select: { fullName: true, status: true } },
        submissions: { select: { createdAt: true }, orderBy: { createdAt: 'desc' } },
      },
      orderBy: [{ removedAt: { sort: 'asc', nulls: 'first' } }, { user: { fullName: 'asc' } }],
    });
    const assignees: TaskAssigneeRowDto[] = rows.map((a) => ({
      userId: a.userId.toString(),
      fullName: a.user.fullName,
      status: a.status,
      completedAt: a.completedAt?.toISOString() ?? null,
      note: a.note,
      removed: a.removedAt !== null,
      locked: a.user.status !== 'ACTIVE',
      submissions: a.submissions.length,
      lastSubmittedAt: a.submissions[0]?.createdAt.toISOString() ?? null,
    }));
    const lastRemind = await this.prisma.auditLog.findFirst({
      where: { action: 'task.remind', targetType: 'task', targetId: task.id },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return {
      task: (await this.toDtos([task], user))[0],
      assignees,
      lastRemindedAt: lastRemind?.createdAt.toISOString() ?? null,
      remindedRecently: !!lastRemind && Date.now() - lastRemind.createdAt.getTime() < DAY_SEC * 1000,
    };
  }

  async addAssignees(user: AuthUser, id: string, selection: AssigneeSelection, meta: ActionMeta = {}): Promise<TaskProgressDto> {
    assertPermission(user, 'task:assign');
    const task = await this.findOrThrow(id);
    const people = await this.resolveSelection(selection);
    const added = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.taskAssignee.findMany({ where: { taskId: task.id, userId: { in: people } } });
      const fresh = people.filter((p) => !existing.some((e) => e.userId === p));
      const revived = existing.filter((e) => e.removedAt !== null).map((e) => e.id);
      await tx.taskAssignee.createMany({ data: fresh.map((userId) => ({ taskId: task.id, userId })), skipDuplicates: true });
      if (revived.length) await tx.taskAssignee.updateMany({ where: { id: { in: revived } }, data: { removedAt: null, removedBy: null } });
      const total = (await tx.taskAssignee.count({ where: { taskId: task.id, removedAt: null } }));
      if (total > TASK_MAX_ASSIGNEES) throw new BadRequestException(`Một việc giao tối đa ${TASK_MAX_ASSIGNEES} người`);
      const agg = aggregateStatus(await this.states(task.id, tx), task.status);
      await tx.task.update({
        where: { id: task.id },
        data: { status: task.status === 'OVERDUE' && agg.status !== 'DONE' ? 'OVERDUE' : agg.status, completedAt: agg.completedAt },
      });
      return [...fresh, ...existing.filter((e) => revived.includes(e.id)).map((e) => e.userId)];
    });
    await this.record(user, 'add_assignees', task, meta, { added: added.length });
    await this.notifications.notify(
      added.map((userId) => ({ userId, title: 'Bạn được giao việc mới', body: `Việc "${task.title}", hạn ${fmt(task.dueAt)}.` })),
      'web',
      { category: 'task_assigned', ref: { type: 'task', id: task.id } },
    );
    return this.progress(user, id);
  }

  // Gỡ một người khỏi việc: không xoá (giữ bài nộp, bình luận), không còn tính vào mẫu số; có audit.
  async removeAssignee(user: AuthUser, id: string, userId: string, meta: ActionMeta = {}): Promise<TaskProgressDto> {
    assertPermission(user, 'task:assign');
    const task = await this.findOrThrow(id);
    const row = await this.activeAssignee(task.id, userId);
    if (!row) throw new NotFoundException('Người này không có trong danh sách nhận việc');
    await this.prisma.$transaction(async (tx) => {
      const others = await tx.taskAssignee.findFirst({
        where: { taskId: task.id, ...COUNTED, id: { not: row.id } },
        orderBy: { id: 'asc' },
      });
      // Phải còn ít nhất một người nhận còn tính (tài khoản đang hoạt động).
      if (!others) throw new BadRequestException('Việc phải còn ít nhất một người nhận; muốn huỷ việc thì xoá việc');
      await tx.taskAssignee.update({ where: { id: row.id }, data: { removedAt: new Date(), removedBy: BigInt(user.id) } });
      const agg = aggregateStatus(await this.states(task.id, tx), task.status);
      await tx.task.update({
        where: { id: task.id },
        data: {
          // tasks.assignee_id luôn là một người còn nhận (API cũ đọc trường này).
          assigneeId: task.assigneeId === row.userId ? others.userId : undefined,
          status: task.status === 'OVERDUE' && agg.status !== 'DONE' ? 'OVERDUE' : agg.status,
          completedAt: agg.completedAt,
        },
      });
    });
    await this.record(user, 'remove_assignee', task, meta, { userId });
    return this.progress(user, id);
  }

  // Bước 39: việc đang mở người này giao; với task:read:all còn thấy việc người khác giao (chỉ số lượng, không tên).
  // `multiOnly`: chỉ việc của chính mình giao từ 2 người trở lên (bản tin tuần).
  async followUp(user: AuthUser, opts: { multiOnly?: boolean } = {}, now = new Date()): Promise<TaskFollowUp[]> {
    this.assertCanSeeProgress(user);
    const all = can(user, 'task:read:all') && !opts.multiOnly;
    const tasks = await this.prisma.task.findMany({
      where: { status: { not: 'DONE' }, ...(all ? {} : { createdBy: BigInt(user.id) }) },
      select: {
        id: true,
        title: true,
        dueAt: true,
        createdBy: true,
        assignees: {
          where: COUNTED,
          select: {
            status: true,
            user: { select: { fullName: true, teacherProfile: { select: { department: { select: { name: true } } } } } },
          },
        },
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    const picked = tasks.filter((t) => t.assignees.length > (opts.multiOnly ? 1 : 0)).slice(0, FOLLOW_UP_MAX);
    const reminded = await this.prisma.auditLog.findMany({
      where: {
        action: 'task.remind',
        targetType: 'task',
        targetId: { in: picked.map((t) => t.id) },
        createdAt: { gt: new Date(now.getTime() - DAY_SEC * 1000) },
      },
      select: { targetId: true },
    });
    return picked.map((t) => {
      const own = t.createdBy.toString() === user.id;
      const departments = new Map<string, { name: string; total: number; done: number }>();
      for (const a of t.assignees) {
        const name = a.user.teacherProfile?.department?.name ?? NO_DEPARTMENT;
        const d = departments.get(name) ?? { name, total: 0, done: 0 };
        d.total++;
        if (a.status === 'DONE') d.done++;
        departments.set(name, d);
      }
      const pendingNames = t.assignees
        .filter((a) => a.status !== 'DONE')
        .map((a) => a.user.fullName)
        .sort((a, b) => a.localeCompare(b, 'vi'))
        .slice(0, PENDING_NAMES_MAX);
      return {
        id: t.id.toString(),
        title: t.title,
        dueAt: t.dueAt.toISOString(),
        overdue: t.dueAt < now,
        own,
        total: t.assignees.length,
        done: t.assignees.filter((a) => a.status === 'DONE').length,
        // Tổ còn nhiều người chưa xong lên trước.
        byDepartment: [...departments.values()].sort((a, b) => b.total - b.done - (a.total - a.done) || a.name.localeCompare(b.name, 'vi')),
        ...(own ? { pendingNames } : {}),
        remindedToday: reminded.some((r) => r.targetId === t.id),
      };
    });
  }

  // Bước 39: kiểm một việc sẽ giao (bước trong kế hoạch của Trợ lý AI) mà không ghi gì: quyền, người nhận, số người nhận.
  async previewCreate(
    user: AuthUser,
    input: CreateTaskInput,
    now = new Date(),
  ): Promise<{ title: string; recipients: number; groupsLabel: string }> {
    assertPermission(user, 'task:assign');
    if (input.dueAt.getTime() <= now.getTime()) throw new BadRequestException('Hạn chót phải ở tương lai');
    const title = stripHtml(input.title).trim();
    if (!title) throw new BadRequestException('Chưa nhập tên công việc');
    const people = await this.resolveSelection({
      ...input.assignees,
      userIds: [...(input.assigneeId ? [input.assigneeId] : []), ...(input.assignees?.userIds ?? [])],
    });
    const departmentIds = input.assignees?.departmentIds ?? [];
    const departments = departmentIds.length
      ? await this.prisma.department.findMany({ where: { id: { in: departmentIds.map((d) => parseId(d)) } }, select: { name: true } })
      : [];
    const singles = (input.assignees?.userIds?.length ?? 0) + (input.assigneeId ? 1 : 0);
    const parts = [
      ...departments.map((d) => `tổ ${d.name}`),
      ...(input.assignees?.groups ?? []).map((g) => TASK_GROUP_NAMES[g].toLowerCase()),
      ...(singles > 0 ? [`${singles} người chọn riêng`] : []),
    ];
    return { title, recipients: people.length, groupsLabel: parts.join(', ') };
  }

  // Bước 39: kiểm trước một lần nhắc (kế hoạch của Trợ lý AI): quyền, việc có thật, số người chưa xong, đã nhắc hôm nay chưa.
  async previewRemind(user: AuthUser, id: string): Promise<{ title: string; pending: number; remindedToday: boolean }> {
    assertPermission(user, 'task:assign');
    const task = await this.findOrThrow(id);
    const pending = await this.prisma.taskAssignee.count({ where: { taskId: task.id, ...COUNTED, status: { not: 'DONE' } } });
    const last = await this.prisma.auditLog.findFirst({
      where: { action: 'task.remind', targetType: 'task', targetId: task.id, createdAt: { gt: new Date(Date.now() - DAY_SEC * 1000) } },
      select: { id: true },
    });
    return { title: task.title, pending, remindedToday: !!last };
  }

  // Nhắc những người còn tính mà chưa xong: Telegram nếu đã liên kết, không thì hộp thông báo web. Tối đa 1 lần/ngày/việc.
  // Bước 39: `message` (do Trợ lý AI viết, một đoạn cho cả lần nhắc) thay câu mặc định; hệ thống làm sạch bằng defang(),
  // cắt TASK_REMIND_MESSAGE_MAX ký tự và tự thêm "Chào <họ tên>," cho từng người. Không bao giờ kèm tên người khác.
  async remind(user: AuthUser, id: string, meta: ActionMeta = {}, opts: { message?: string } = {}): Promise<{ reminded: number }> {
    assertPermission(user, 'task:assign');
    const task = await this.findOrThrow(id);
    const pending = await this.prisma.taskAssignee.findMany({
      where: { taskId: task.id, ...COUNTED, status: { not: 'DONE' } },
      select: { userId: true, user: { select: { telegramChatId: true, fullName: true } } },
    });
    if (pending.length === 0) return { reminded: 0 };
    const { count, retryAfterSec } = await this.limits.increment('task-remind', task.id.toString(), DAY_SEC);
    if (count > 1) {
      throw new HttpException(
        `Việc này đã được nhắc trong hôm nay, có thể nhắc lại sau ${Math.ceil(retryAfterSec / 3600)} giờ`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const title = 'Nhắc việc chưa xong';
    const custom = opts.message ? defang(opts.message.replace(/\s+/g, ' ').trim().slice(0, TASK_REMIND_MESSAGE_MAX)) : '';
    const body = (fullName: string) =>
      custom ? `Chào ${fullName},\n${custom}` : `Việc "${task.title}" (hạn ${fmt(task.dueAt)}) bạn chưa báo hoàn thành.`;
    const item = (p: (typeof pending)[number]) => ({ userId: p.userId, title, body: body(p.user.fullName) });
    // Bước 43: loại `task_reminder` → người chưa liên kết Telegram (hoặc bật "nhận cả tin thường") nhận thêm email; mốc theo ngày.
    const remindOpts = { category: 'task_reminder' as const, ref: { type: 'task', id: task.id }, mark: `remind:${vnDayMark()}` };
    await this.notifications.notify(pending.filter((p) => p.user.telegramChatId).map(item), 'telegram', remindOpts);
    await this.notifications.notify(pending.filter((p) => !p.user.telegramChatId).map(item), 'web', remindOpts);
    await this.record(user, 'remind', task, meta, { reminded: pending.length, ...(custom ? { written: true } : {}) });
    return { reminded: pending.length };
  }

  // ───────────── Bước 37: luồng trao đổi, nộp kết quả ─────────────

  // Luồng của một người nhận: người nhận xem luồng của mình; người giao xem luồng của bất kỳ ai (`userId`), hoặc chỉ tin chung.
  async thread(user: AuthUser, id: string, userId?: string): Promise<TaskThreadDto> {
    this.readScope(user, true);
    const task = await this.findOrThrow(id);
    const manager = can(user, 'task:assign');
    const target = userId ?? user.id;
    if (target !== user.id && !manager) throw new ForbiddenException('Bạn chỉ xem được trao đổi của chính mình');
    const row = await this.prisma.taskAssignee.findUnique({
      where: { taskId_userId: { taskId: task.id, userId: BigInt(target) } },
      include: { user: { select: { fullName: true, status: true } } },
    });
    const isSelf = !!row && row.userId.toString() === user.id && row.removedAt === null;
    if (!manager && !isSelf) throw new ForbiddenException('Bạn không được xem công việc của người khác');
    if (userId && !row) throw new NotFoundException('Người này không có trong danh sách nhận việc');
    const thread = row && (isSelf || manager) ? row : null;

    const [broadcasts, comments, submissions] = await Promise.all([
      this.prisma.taskComment.findMany({
        where: { taskId: task.id, assigneeId: null },
        include: { author: { select: { fullName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      thread
        ? this.prisma.taskComment.findMany({
            where: { taskId: task.id, assigneeId: thread.id },
            include: { author: { select: { fullName: true } } },
            orderBy: { createdAt: 'asc' },
          })
        : [],
      thread
        ? this.prisma.taskSubmission.findMany({
            where: { assigneeId: thread.id },
            include: { files: { include: { file: true }, orderBy: { position: 'asc' } } },
            orderBy: { createdAt: 'desc' },
          })
        : [],
    ]);
    const toComment = (c: (typeof broadcasts)[number]): TaskCommentDto => ({
      id: c.id.toString(),
      body: c.body,
      authorName: c.author.fullName,
      mine: c.authorId.toString() === user.id,
      broadcast: c.assigneeId === null,
      createdAt: c.createdAt.toISOString(),
    });
    return {
      assignee: thread
        ? { userId: thread.userId.toString(), fullName: thread.user.fullName, status: thread.status, note: thread.note }
        : null,
      broadcasts: broadcasts.map(toComment),
      comments: comments.map(toComment),
      submissions: submissions.map(
        (s): TaskSubmissionDto => ({
          id: s.id.toString(),
          content: s.content,
          createdAt: s.createdAt.toISOString(),
          files: s.files.map((f) => toPrivateFileDto(f.file)),
        }),
      ),
      canComment: !!thread && (isSelf || manager) && thread.removedAt === null,
      canBroadcast: manager,
      canSubmit: isSelf,
    };
  }

  // Người nhận viết vào luồng của mình; người giao viết vào luồng của một người (`userId`) hoặc gửi tin chung (bỏ trống).
  async comment(user: AuthUser, id: string, input: CommentInput, meta: ActionMeta = {}): Promise<TaskCommentDto> {
    this.readScope(user, true);
    const manager = can(user, 'task:assign');
    if (input.userId && input.userId !== user.id && !manager) throw new ForbiddenException('Bạn chỉ trao đổi được trong việc của mình');
    const task = await this.findOrThrow(id);
    const self = await this.activeAssignee(task.id, user.id);
    let thread: { id: bigint; userId: bigint } | null = null;
    if (input.userId) {
      thread = await this.activeAssignee(task.id, input.userId);
      if (!thread) throw new NotFoundException('Người này không có trong danh sách nhận việc');
    } else if (self) {
      thread = self;
    } else if (!manager) {
      throw new ForbiddenException('Bạn không được xem công việc của người khác');
    }
    const body = stripHtml(input.body).trim();
    if (!body) throw new BadRequestException('Chưa nhập nội dung');
    const { count } = await this.limits.increment('task-comment', user.id, 3600);
    if (count > COMMENTS_PER_HOUR) throw new HttpException('Bạn gửi quá nhiều tin, thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    const row = await this.prisma.taskComment.create({
      data: { taskId: task.id, assigneeId: thread?.id ?? null, authorId: BigInt(user.id), body },
      include: { author: { select: { fullName: true } } },
    });
    await this.record(user, 'comment', task, meta, { thread: thread ? 'private' : 'broadcast' });
    // Báo bên kia (hộp thông báo web, không kèm nội dung tin).
    const recipients = !thread
      ? (await this.prisma.taskAssignee.findMany({ where: { taskId: task.id, ...COUNTED }, select: { userId: true } })).map((a) => a.userId)
      : thread.userId.toString() === user.id
        ? [task.createdBy]
        : [thread.userId];
    await this.notifications.notify(
      recipients
        .filter((r) => r.toString() !== user.id)
        .map((userId) => ({
          userId,
          title: thread ? 'Có trao đổi mới về công việc' : 'Người giao việc gửi tin chung',
          body: `Việc "${task.title}": ${row.author.fullName} vừa gửi tin mới.`,
        })),
      'web',
    );
    return {
      id: row.id.toString(),
      body: row.body,
      authorName: row.author.fullName,
      mine: true,
      broadcast: row.assigneeId === null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  // Người nhận nộp kết quả: nội dung ngắn + tối đa 5 tệp đã tải lên kho riêng tư (đã kiểm magic bytes khi hoàn tất).
  async submit(user: AuthUser, id: string, input: SubmitInput, meta: ActionMeta = {}): Promise<TaskSubmissionDto> {
    this.readScope(user, true);
    const task = await this.findOrThrow(id);
    const self = await this.activeAssignee(task.id, user.id);
    if (!self) throw new ForbiddenException('Chỉ người được giao việc mới nộp được kết quả');
    const { count } = await this.limits.increment('task-submit', user.id, 3600);
    if (count > SUBMISSIONS_PER_HOUR) throw new HttpException('Bạn nộp quá nhiều lần, thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    const files = await this.files.claim(user, input.fileIds, 'TASK_SUBMISSION');
    const content = input.content ? stripHtml(input.content).trim() || null : null;
    if (!content && files.length === 0) throw new BadRequestException('Cần nội dung hoặc ít nhất một tệp');
    const submission = await this.prisma.$transaction(async (tx) => {
      const created = await tx.taskSubmission.create({
        data: {
          taskId: task.id,
          assigneeId: self.id,
          content,
          files: { create: files.map((f, i) => ({ fileId: f.id, position: i })) },
        },
      });
      if (input.markDone) {
        await tx.taskAssignee.updateMany({ where: { id: self.id, status: { not: 'DONE' } }, data: { status: 'DONE', completedAt: new Date() } });
        const agg = aggregateStatus(await this.states(task.id, tx), task.status);
        await tx.task.update({ where: { id: task.id }, data: { status: agg.status, completedAt: agg.completedAt } });
      }
      return created;
    });
    await this.record(user, 'submit', task, meta, { files: files.length, markDone: input.markDone || undefined });
    if (task.createdBy.toString() !== user.id) {
      await this.notifications.notify(
        [{ userId: task.createdBy, title: 'Có kết quả nộp cho công việc', body: `Việc "${task.title}": ${user.fullName} vừa nộp kết quả.` }],
        'web',
      );
    }
    return { id: submission.id.toString(), content, createdAt: submission.createdAt.toISOString(), files: files.map(toPrivateFileDto) };
  }

  // URL tải tệp bài nộp (ký sẵn 5 phút): chỉ chính người nộp và người giao. Người khác: 404 (không lộ tệp có tồn tại).
  async fileUrl(user: AuthUser, id: string, fileId: string, meta: ActionMeta = {}): Promise<PrivateFileUrlDto> {
    this.readScope(user, true);
    const link = await this.prisma.taskSubmissionFile.findUnique({
      where: { fileId: parseId(fileId) },
      include: { file: true, submission: { include: { assignee: { select: { userId: true } } } } },
    });
    const ok =
      !!link &&
      link.submission.taskId === parseId(id) &&
      (link.submission.assignee.userId.toString() === user.id || can(user, 'task:assign'));
    if (!link || !ok) throw new NotFoundException('Không tìm thấy tệp');
    await this.audit.record({
      userId: user.id,
      channel: meta.channel ?? 'web',
      action: 'task.file_download',
      targetType: 'task',
      targetId: link.submission.taskId.toString(),
      params: { fileId },
      ok: true,
      ip: meta.ip,
    });
    return this.files.readUrl(link.file);
  }

  // ───────────── nội bộ ─────────────

  // all = xem mọi việc, own = chỉ việc của mình; không có quyền nào thì 403. `orAssign`: người giao (task:assign) cũng được.
  private readScope(user: AuthUser, orAssign = false): 'all' | 'own' {
    if (can(user, 'task:read:all')) return 'all';
    if (orAssign && can(user, 'task:assign')) return 'all';
    if (can(user, 'task:read:own')) return 'own';
    throw new ForbiddenException(
      `Tài khoản ${user.fullName} không được xem công việc`,
    );
  }

  private assertCanSeeProgress(user: AuthUser): void {
    if (!can(user, 'task:assign') && !can(user, 'task:read:all')) {
      throw new ForbiddenException(
        `Tài khoản ${user.fullName} không được xem danh sách người phụ trách`,
      );
    }
  }

  private async findOrThrow(id: string): Promise<TaskRow> {
    const task = await this.prisma.task.findUnique({
      where: { id: parseId(id) },
      include: WITH_USERS,
    });
    if (!task) throw new NotFoundException('Không tìm thấy công việc');
    return task;
  }

  // Dòng người nhận chưa bị gỡ của người này (null nếu không phải người nhận).
  private activeAssignee(taskId: bigint, userId: string) {
    return this.prisma.taskAssignee.findFirst({ where: { taskId, userId: BigInt(userId), removedAt: null } });
  }

  private async states(taskId: bigint, tx: Prisma.TransactionClient = this.prisma): Promise<AssigneeState[]> {
    const rows = await tx.taskAssignee.findMany({ where: { taskId }, select: ASSIGNEE_STATE });
    return rows.map(stateOf);
  }

  private async activeAssigneeOrThrow(assigneeId: string): Promise<bigint> {
    const assignee = await this.prisma.user.findUnique({
      where: { id: parseId(assigneeId) },
    });
    if (!assignee || assignee.status !== 'ACTIVE') {
      throw new BadRequestException('Người phụ trách không tồn tại hoặc đã bị khóa');
    }
    return assignee.id;
  }

  // Danh sách người nhận chốt lúc giao: chỉ tài khoản đang hoạt động, không gồm học sinh, không trùng.
  private async resolveSelection(selection: AssigneeSelection): Promise<bigint[]> {
    const out = new Set<string>();
    const userIds = [...new Set(selection.userIds ?? [])];
    if (userIds.length) {
      const found = await this.prisma.user.findMany({
        where: {
          id: { in: userIds.map((u) => parseId(u)) },
          status: 'ACTIVE',
          roles: { some: { role: { code: { not: 'STUDENT' } } } },
        },
        select: { id: true },
      });
      if (found.length !== userIds.length) throw new BadRequestException('Người phụ trách không tồn tại hoặc đã bị khóa');
      for (const u of found) out.add(u.id.toString());
    }
    if (selection.departmentIds?.length) {
      const ids = [...new Set(selection.departmentIds)].map((d) => parseId(d));
      if ((await this.prisma.department.count({ where: { id: { in: ids } } })) !== ids.length) {
        throw new BadRequestException('Không tìm thấy tổ chuyên môn đã chọn');
      }
      const teachers = await this.prisma.teacherProfile.findMany({
        where: activeTeacherProfileWhere({ departmentId: { in: ids } }, { status: 'ACTIVE' }),
        select: { userId: true },
      });
      for (const t of teachers) out.add(t.userId.toString());
    }
    for (const group of selection.groups ?? []) {
      for (const u of await this.groupMembers(group)) out.add(u.toString());
    }
    if (out.size === 0) throw new BadRequestException('Không có người nhận nào đang hoạt động trong lựa chọn này');
    if (out.size > TASK_MAX_ASSIGNEES) throw new BadRequestException(`Một việc giao tối đa ${TASK_MAX_ASSIGNEES} người`);
    return [...out].map((u) => BigInt(u));
  }

  private async groupMembers(group: TaskGroup): Promise<bigint[]> {
    if (group === 'HOMEROOM') {
      const classes = await this.prisma.schoolClass.findMany({
        where: { schoolYear: { isCurrent: true }, homeroomTeacher: { status: 'ACTIVE' } },
        select: { homeroomTeacherId: true },
      });
      return [...new Set(classes.map((c) => c.homeroomTeacherId!.toString()))].map((u) => BigInt(u));
    }
    const teachers = await this.prisma.user.findMany({
      where: activeTeacherWhere({ status: 'ACTIVE' }),
      select: { id: true },
    });
    return teachers.map((t) => t.id);
  }

  // TaskDto kèm số người nhận còn tính, số đã xong và trạng thái riêng của người xem (2 truy vấn cho cả danh sách).
  private async toDtos(tasks: TaskRow[], viewer: AuthUser): Promise<TaskDto[]> {
    if (tasks.length === 0) return [];
    const ids = tasks.map((t) => t.id);
    const [groups, mine] = await Promise.all([
      this.prisma.taskAssignee.groupBy({
        by: ['taskId', 'status'],
        where: { taskId: { in: ids }, ...COUNTED },
        _count: { _all: true },
      }),
      this.prisma.taskAssignee.findMany({
        where: { taskId: { in: ids }, userId: BigInt(viewer.id), removedAt: null },
        select: { taskId: true, status: true },
      }),
    ]);
    return tasks.map((task) => {
      const own = groups.filter((g) => g.taskId === task.id);
      return {
        id: task.id.toString(),
        title: task.title,
        description: task.description,
        assigneeId: task.assigneeId.toString(),
        assigneeName: task.assignee.fullName,
        createdById: task.createdBy.toString(),
        createdByName: task.creator.fullName,
        priority: task.priority,
        status: task.status,
        dueAt: task.dueAt.toISOString(),
        completedAt: task.completedAt?.toISOString() ?? null,
        overdue: task.status !== 'DONE' && task.dueAt.getTime() < Date.now(),
        assigneeCount: own.reduce((s, g) => s + g._count._all, 0),
        doneCount: own.find((g) => g.status === 'DONE')?._count._all ?? 0,
        myStatus: mine.find((m) => m.taskId === task.id)?.status ?? null,
      };
    });
  }

  private record(
    user: AuthUser,
    action: string,
    task: { id: bigint },
    meta: ActionMeta,
    params: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      userId: user.id,
      channel: meta.channel ?? 'web',
      action: `task.${action}`,
      targetType: 'task',
      targetId: task.id.toString(),
      params,
      ok: true,
      ip: meta.ip,
    });
  }
}

