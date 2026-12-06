import { ABSENCE_SESSIONS, AUDIENCES, SOCIAL_CARD_FIELD_LIMITS, SOCIAL_CARD_TEMPLATES, SOCIAL_TEXT_MAX, SOCIAL_ZALO_TITLE_MAX, EVENT_REMIND_MAX, EVENT_REMIND_OPTIONS, PLAN_MAX_STEPS_LIMIT, TASK_GROUPS, TASK_PRIORITIES, TASK_REMIND_MESSAGE_MAX, type PlanStepKind } from '@pvh/shared';
import { z } from 'zod';
import { newPostToolSchema } from '../posts/dto/create-post.dto.js';
import type { PermissionRequirement } from '../agent/agent-tool-rules.js';

// Bước 39 – dữ liệu của từng loại bước (tool `propose_plan`). Mỗi loại chuyển sang đúng input của service nghiệp vụ;
// service tự kiểm quyền, làm sạch nội dung, ghi audit như khi thao tác trên web.

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
const iso = (what: string) => z.iso.datetime({ offset: true, error: `${what} phải là ISO 8601 có múi giờ, ví dụ 2026-11-20T18:00:00+07:00` });
// Mã bài: id có sẵn (list_posts) hoặc {{buocN.id}} của bước tạo bài nháp trong cùng kế hoạch.
const postId = z
  .string()
  .regex(/^(\d{1,18}|\{\{\s*buoc\d{1,2}\.id\s*\}\})$/, 'Mã bài phải là id bài hoặc {{buocN.id}} của bước tạo bài nháp')
  .describe('id bài (list_posts) hoặc "{{buocN.id}}" của bước create_post_draft trước đó');
const audience = {
  audience: z.enum(AUDIENCES).describe('SCHOOL toàn trường, GRADE một khối, CLASS một lớp, TEACHERS chỉ nhân sự; lấy từ find_audience'),
  gradeLevel: z.number().int().min(10).max(12).optional().describe('Với GRADE'),
  classId: id.optional().describe('Với CLASS: classId từ find_audience'),
};

export const PLAN_STEP_SCHEMAS = {
  create_event: z.object({
    kind: z.literal('create_event'),
    title: z.string().trim().min(1).max(255),
    location: z.string().trim().max(255).optional(),
    startAt: iso('Giờ bắt đầu'),
    endAt: iso('Giờ kết thúc'),
    ...audience,
    audience: audience.audience.optional().describe('Mặc định SCHOOL (hiện trên lịch công khai)'),
    remindOffsets: z
      .array(z.number().int().refine((v) => (EVENT_REMIND_OPTIONS as readonly number[]).includes(v), 'Mốc nhắc không hợp lệ'))
      .max(EVENT_REMIND_MAX)
      .optional()
      .describe('Số phút nhắc trước giờ bắt đầu (60, 180, 1440 = 1 ngày, 2880, 10080), tối đa 2; bỏ trống = mặc định của trường; [] = không nhắc'),
    important: z.boolean().optional().describe('Chỉ khi người dùng nói rõ là quan trọng'),
  }),
  send_announcement: z.object({
    kind: z.literal('send_announcement'),
    title: z.string().trim().min(1).max(200),
    content: z.string().trim().min(1).max(5000).describe('Văn bản thường (xuống dòng bằng \\n, đoạn cách bằng dòng trống); dùng được {{buocN.tieu_de}}, {{buocN.thoi_gian}}, {{buocN.dia_diem}}, {{buocN.lien_ket}}'),
    ...audience,
    publishAt: iso('Giờ gửi').optional().describe('Bỏ trống = gửi ngay khi xác nhận; có giá trị = hẹn giờ gửi'),
    pinned: z.boolean().optional(),
    important: z
      .boolean()
      .optional()
      .describe('Chỉ khi người dùng nói rõ là quan trọng/khẩn: gửi thêm email (và Telegram) cho người nhận; giáo viên có giới hạn mỗi tuần'),
  }),
  create_task: z.object({
    kind: z.literal('create_task'),
    title: z.string().trim().min(1).max(255),
    description: z.string().trim().max(5000).optional(),
    assigneeIds: z.array(id).max(200).optional().describe('id từng người (list_assignees)'),
    departmentIds: z.array(id).max(50).optional().describe('id tổ chuyên môn (list_assignee_groups)'),
    groups: z.array(z.enum(TASK_GROUPS)).optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    dueAt: iso('Hạn chót'),
  }),
  create_post_draft: newPostToolSchema.extend({ kind: z.literal('create_post_draft') }),
  submit_post: z.object({ kind: z.literal('submit_post'), postId }),
  schedule_post: z.object({ kind: z.literal('schedule_post'), postId, publishAt: iso('Giờ đăng') }),
  remind_task: z.object({
    kind: z.literal('remind_task'),
    taskId: id.describe('id việc (task_progress)'),
    message: z
      .string()
      .trim()
      .max(TASK_REMIND_MESSAGE_MAX)
      .optional()
      .describe(`Một đoạn nhắc lịch sự (≤ ${TASK_REMIND_MESSAGE_MAX} ký tự) theo tên việc và hạn; hệ thống tự thêm "Chào <họ tên>," cho từng người. Không nêu tên người khác`),
  }),
  // Bước 40: giáo viên nghỉ (luôn ghi TRƯỚC các tiết dạy thay của người đó) và dạy thay một tiết theo ngày.
  record_absence: z.object({
    kind: z.literal('record_absence'),
    teacherId: id.describe('id giáo viên nghỉ (list_assignees)'),
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD'),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD'),
    session: z.enum(ABSENCE_SESSIONS).default('FULL_DAY'),
    reason: z.string().trim().max(200).optional(),
  }),
  create_substitution: z.object({
    kind: z.literal('create_substitution'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD'),
    period: z.number().int().min(1).max(10),
    classId: id.describe('classId từ find_substitutes'),
    substituteTeacherId: id.nullable().describe('teacherId người dạy thay (find_substitutes); null = để tiết trống, lớp tự học'),
    reason: z.string().trim().max(200).optional(),
  }),
  // Bước 54: soạn bài mạng xã hội (ảnh thẻ theo mẫu) từ bài web rồi hẹn đăng; bài web phải đã đăng/đã hẹn trước giờ này.
  share_to_social: z.object({
    kind: z.literal('share_to_social'),
    postId,
    channels: z.array(z.enum(['FACEBOOK', 'ZALO'])).min(1).max(2),
    publishAt: iso('Giờ đăng mạng xã hội').describe('≥ 5 phút sau hiện tại, không sớm hơn giờ đăng bài web'),
    facebookText: z.string().trim().max(SOCIAL_TEXT_MAX).optional().describe('Chữ bài Facebook (theo quy tắc giọng văn của draft_social_post)'),
    zaloTitle: z.string().trim().max(SOCIAL_ZALO_TITLE_MAX).optional(),
    zaloText: z.string().trim().max(SOCIAL_TEXT_MAX).optional(),
    template: z.enum(SOCIAL_CARD_TEMPLATES).default('news'),
    headline: z.string().trim().min(1).max(SOCIAL_CARD_FIELD_LIMITS.headline),
    badge: z.string().trim().max(SOCIAL_CARD_FIELD_LIMITS.badge).optional(),
    subline: z.string().trim().max(SOCIAL_CARD_FIELD_LIMITS.subline).optional(),
    photoMediaIds: z.array(id).max(3).optional().describe('Ảnh thật (ảnh của bài); mẫu news cần ít nhất 1'),
  }),
} satisfies Record<PlanStepKind, z.ZodObject>;

// Bước 47: quyền để được ĐỀ XUẤT từng loại bước – đúng quyền mà hàm xem trước của service kiểm (`check` ở
// AgentPlansService). Tool propose_plan của mỗi người chỉ mô tả và nhận các loại bước người đó làm được; service vẫn kiểm
// lại từng bước lúc đề xuất và lúc chạy.
export const PLAN_STEP_REQUIRES = {
  // EventsService.previewCreate: post:approve (sự kiện là việc của BGH, Biên tập viên).
  create_event: { anyOf: ['post:approve'] },
  send_announcement: { anyOf: ['announcement:send'] },
  create_task: { anyOf: ['task:assign'] },
  create_post_draft: { anyOf: ['post:create'] },
  submit_post: { anyOf: ['post:create'] },
  // Luật `approve` của POST_RULES cần đủ post:approve và post:schedule.
  schedule_post: { allOf: ['post:approve', 'post:schedule'] },
  remind_task: { anyOf: ['task:assign'] },
  record_absence: { anyOf: ['timetable:manage'] },
  create_substitution: { anyOf: ['timetable:manage'] },
  share_to_social: { anyOf: ['social:publish'] },
} as const satisfies Record<PlanStepKind, PermissionRequirement>;

// Schema của tool propose_plan cho một người: chỉ các loại bước họ làm được (thứ tự cố định theo PLAN_STEP_KINDS).
export function proposePlanSchemaFor(kinds: readonly PlanStepKind[]) {
  const options = kinds.map((k) => PLAN_STEP_SCHEMAS[k]);
  const step = options.length === 1 ? options[0]! : z.discriminatedUnion('kind', options as [ (typeof options)[number], ...(typeof options)[number][] ]);
  return {
    title: proposePlanSchema.title,
    steps: z.array(step).min(1).max(PLAN_MAX_STEPS_LIMIT),
  };
}

export const planStepSchema = z.discriminatedUnion('kind', [
  PLAN_STEP_SCHEMAS.create_event,
  PLAN_STEP_SCHEMAS.send_announcement,
  PLAN_STEP_SCHEMAS.create_task,
  PLAN_STEP_SCHEMAS.create_post_draft,
  PLAN_STEP_SCHEMAS.submit_post,
  PLAN_STEP_SCHEMAS.schedule_post,
  PLAN_STEP_SCHEMAS.remind_task,
  PLAN_STEP_SCHEMAS.record_absence,
  PLAN_STEP_SCHEMAS.create_substitution,
  PLAN_STEP_SCHEMAS.share_to_social,
]);
export type PlanStep = z.infer<typeof planStepSchema>;
export type StepOf<K extends PlanStepKind> = Extract<PlanStep, { kind: K }>;

export const proposePlanSchema = {
  title: z.string().trim().min(1).max(120).describe('Tên ngắn của kế hoạch, ví dụ "Họp phụ huynh khối 10"'),
  steps: z.array(planStepSchema).min(1).max(PLAN_MAX_STEPS_LIMIT),
};

// Văn bản thường → HTML đoạn (giống ô soạn thông báo trên web): thoát HTML, dòng trống tách đoạn, xuống dòng thành <br>.
export function textToHtml(text: string): string {
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => `<p>${escape(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
