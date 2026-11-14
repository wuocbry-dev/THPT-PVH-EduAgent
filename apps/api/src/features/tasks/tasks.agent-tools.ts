import { tool } from '@anthropic-ai/claude-agent-sdk';
import { BadRequestException, Injectable } from '@nestjs/common';
import { SETTABLE_TASK_STATUSES, TASK_GROUPS, TASK_PRIORITIES } from '@pvh/shared';
import { z } from 'zod';
import {
  jsonResult,
  type AgentContext,
  type AgentToolProvider,
} from '../agent/agent-tool.js';
import { createTaskSchema } from './dto/tasks.dto.js';
import { TasksService } from './tasks.service.js';

// Mọi tool gọi service để service tự kiểm tra quyền; quyền không do LLM quyết định.
@Injectable()
export class TasksAgentTools implements AgentToolProvider {
  constructor(private readonly tasks: TasksService) {}

  buildTools({ user, channel }: AgentContext) {
    const meta = { channel };
    return [
      tool(
        'check_deadlines',
        'Liệt kê công việc chưa xong sắp đến hạn trong N giờ tới, kèm các việc đã quá hạn (overdue = true).',
        { withinHours: z.number().int().min(1).max(720).default(48) },
        async ({ withinHours }) =>
          jsonResult(await this.tasks.listDeadlines(user, withinHours)),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'list_assignees',
        'Liệt kê nhân sự có thể được giao việc (id và họ tên). Dùng để tìm assigneeId trước khi tạo việc.',
        {},
        async () => jsonResult(await this.tasks.listAssignees(user)),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'update_task_status',
        'Đổi trạng thái một công việc (TODO, IN_PROGRESS, DONE). Chỉ người được giao việc hoặc người có quyền giao việc mới làm được; DONE sẽ ghi thời điểm hoàn thành.',
        {
          taskId: z.string().describe('id công việc, lấy từ check_deadlines'),
          status: z.enum(SETTABLE_TASK_STATUSES),
        },
        async ({ taskId, status }) =>
          jsonResult(await this.tasks.setStatus(user, taskId, status, meta)),
      ),
      tool(
        'list_assignee_groups',
        'Liệt kê tổ chuyên môn (id, tên, số giáo viên đang hoạt động) và nhóm có sẵn (HOMEROOM = mọi giáo viên chủ nhiệm, ALL_TEACHERS = toàn bộ giáo viên) để giao việc cho nhiều người cùng lúc.',
        {},
        async () => jsonResult(await this.tasks.assigneeGroups(user)),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'create_task',
        'Tạo và giao một công việc (chỉ người có quyền giao việc). Giao cho từng người (assigneeIds, lấy từ list_assignees), cả tổ chuyên môn (departmentIds, lấy từ list_assignee_groups) và/hoặc nhóm (groups); danh sách người nhận chốt lúc giao, chỉ tài khoản đang hoạt động. Hạn chót dueAt là ISO 8601 có múi giờ, ví dụ 2026-11-02T17:00:00+07:00. Kết quả chỉ có số người nhận.',
        {
          title: z.string().describe('Tên công việc'),
          description: z.string().optional(),
          assigneeIds: z.array(z.string()).optional().describe('id từng người nhận, lấy từ list_assignees'),
          departmentIds: z.array(z.string()).optional().describe('id tổ chuyên môn, lấy từ list_assignee_groups'),
          groups: z.array(z.enum(TASK_GROUPS)).optional(),
          priority: z.enum(TASK_PRIORITIES).optional(),
          dueAt: z.string().describe('Hạn chót, ISO 8601 có múi giờ'),
        },
        async ({ assigneeIds, departmentIds, groups, ...rest }) => {
          const parsed = createTaskSchema.safeParse({ ...rest, assignees: { userIds: assigneeIds, departmentIds, groups } });
          if (!parsed.success) {
            throw new BadRequestException(z.prettifyError(parsed.error));
          }
          const task = await this.tasks.create(user, parsed.data, meta);
          // Không trả danh sách người nhận (thông tin cá nhân), chỉ số lượng.
          return jsonResult({ id: task.id, title: task.title, dueAt: task.dueAt, priority: task.priority, assigneeCount: task.assigneeCount });
        },
      ),
      tool(
        'task_progress',
        'Tiến độ các việc đang mở mà người dùng đã giao (người có quyền xem mọi việc thấy thêm việc người khác giao): số đã xong/tổng, theo từng tổ, hạn, đã nhắc hôm nay chưa. Tên người chưa xong (pendingNames) CHỈ có ở việc chính người dùng giao (own = true). Không có nội dung bài nộp hay trao đổi. Muốn nhắc người chưa xong thì đề xuất bước remind_task trong propose_plan.',
        {},
        async () => jsonResult({ tasks: await this.tasks.followUp(user) }),
        { annotations: { readOnlyHint: true } },
      ),
    ];
  }
}
