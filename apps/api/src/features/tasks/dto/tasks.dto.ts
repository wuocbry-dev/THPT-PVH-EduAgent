import {
  SETTABLE_TASK_STATUSES,
  TASK_COMMENT_MAX,
  TASK_GROUPS,
  TASK_MAX_ASSIGNEES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_SUBMISSION_CONTENT_MAX,
  TASK_SUBMISSION_MAX_FILES,
} from '@pvh/shared';
import { z } from 'zod';

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
// ISO 8601 có múi giờ (vd. 2026-11-02T17:00:00+07:00 hoặc ...Z).
const isoDate = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const title = z.string().trim().min(1, 'Chưa nhập tên công việc').max(255);
const description = z.string().trim().max(5000).nullish();

// Bước 37: chọn người nhận theo từng người, tổ chuyên môn, nhóm có sẵn.
export const assigneeSelectionSchema = z.object({
  userIds: z.array(id).max(TASK_MAX_ASSIGNEES).optional(),
  departmentIds: z.array(id).max(50).optional(),
  groups: z.array(z.enum(TASK_GROUPS)).max(TASK_GROUPS.length).optional(),
});
export type AssigneeSelection = z.infer<typeof assigneeSelectionSchema>;

const hasPeople = (s: AssigneeSelection | undefined) => !!(s?.userIds?.length || s?.departmentIds?.length || s?.groups?.length);

export const createTaskSchema = z
  .object({
    title,
    description,
    // Tương thích API cũ: giao cho đúng một người.
    assigneeId: id.optional(),
    assignees: assigneeSelectionSchema.optional(),
    priority: z.enum(TASK_PRIORITIES).default('MEDIUM'),
    dueAt: isoDate,
  })
  .refine((v) => v.assigneeId || hasPeople(v.assignees), { message: 'Chưa chọn người nhận', path: ['assignees'] });
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = z.object({
  title: title.optional(),
  description,
  assigneeId: id.optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  dueAt: isoDate.optional(),
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const setTaskStatusSchema = z.object({
  status: z.enum(SETTABLE_TASK_STATUSES),
  // Người giao đổi trạng thái của một người nhận cụ thể; bỏ trống = của chính mình (người nhận) hoặc cả việc (người giao).
  userId: id.optional(),
  note: z.string().trim().max(500).nullish(),
});
export type SetTaskStatusInput = z.infer<typeof setTaskStatusSchema>;

export const addAssigneesSchema = assigneeSelectionSchema.refine(hasPeople, { message: 'Chưa chọn người nhận' });

export const threadQuerySchema = z.object({ userId: id.optional() });
export type ThreadQuery = z.infer<typeof threadQuerySchema>;

export const commentSchema = z.object({
  body: z.string().trim().min(1, 'Chưa nhập nội dung').max(TASK_COMMENT_MAX),
  // Người giao: viết vào luồng của người nhận này; bỏ trống = tin chung cho mọi người nhận.
  userId: id.optional(),
});
export type CommentInput = z.infer<typeof commentSchema>;

export const submitSchema = z
  .object({
    content: z.string().trim().max(TASK_SUBMISSION_CONTENT_MAX).nullish(),
    fileIds: z.array(id).max(TASK_SUBMISSION_MAX_FILES, `Tối đa ${TASK_SUBMISSION_MAX_FILES} tệp mỗi lần nộp`).default([]),
    // Nộp xong thì đánh dấu đã hoàn thành phần việc của mình.
    markDone: z.boolean().optional(),
  })
  .refine((v) => v.content || v.fileIds.length > 0, { message: 'Cần nội dung hoặc ít nhất một tệp', path: ['content'] });
export type SubmitInput = z.infer<typeof submitSchema>;

export const listTasksQuerySchema = z.object({
  assigneeId: id.optional(),
  // OVERDUE = chưa DONE và đã quá hạn (tính theo due_at), không phụ thuộc cột status.
  status: z.enum(TASK_STATUSES).optional(),
  dueFrom: z.iso.datetime({ offset: true }).optional(),
  dueTo: z.iso.datetime({ offset: true }).optional(),
});
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
