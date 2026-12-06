import { PLAN_STEP_KINDS, type Permission, type PlanStepKind, type Role } from '@pvh/shared';
import { PLAN_STEP_REQUIRES } from '../agent-plans/plan-steps.js';

// Bước 47 – BẢNG QUY TẮC TOOL của Trợ lý AI nhân sự: nguồn duy nhất cho đọc/ghi, xác nhận 2 bước, quyền cần có để được
// ĐƯA tool, nhóm việc và câu mô tả cho khối "Bạn giúp được gì". Thêm tool mới phải khai một mục ở đây (unit test đỏ nếu thiếu).
// Bảng KHÔNG thay kiểm quyền ở service: service vẫn assertPermission (hai lớp); bảng chỉ để không đưa tool người dùng không
// dùng được (AI khỏi gọi thử, khỏi bị tính lạm dụng, prompt ngắn hơn). `requires` phải khớp đúng điều service đang kiểm.

// Điều kiện được đưa tool:
// - `staff`: mọi nhân sự (có vai trò, không phải chỉ học sinh); phạm vi dữ liệu do service lọc;
// - `plan`: người dùng còn ít nhất một loại bước kế hoạch (PLAN_STEP_REQUIRES ở plan-steps.ts);
// - `anyOf`: có ít nhất một quyền; `allOf`: có đủ mọi quyền.
export type PermissionRequirement = { anyOf: readonly Permission[] } | { allOf: readonly Permission[] };
export type ToolRequirement = 'staff' | 'plan' | PermissionRequirement;

export const TOOL_GROUPS = ['posts', 'publish', 'tasks', 'announcements', 'documents', 'plans', 'timetable', 'library', 'system', 'routines', 'calendar', 'page'] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];

export interface AgentToolRule {
  mode: 'read' | 'write';
  // Tool chỉ ĐỀ XUẤT (agent_actions), thao tác chạy khi chính người ra lệnh bấm Xác nhận.
  confirm: boolean;
  requires: ToolRequirement;
  group: ToolGroup;
  // Câu ngắn tiếng Việt cho khối "Bạn giúp được gì" (không tên tool, không tên quyền). Câu trùng trong một nhóm được gộp.
  can: string;
}

// Người dùng tối thiểu cần để xét quyền (AuthUser, hoặc vai trò mẫu khi in bảng tài liệu).
export interface RuleSubject {
  roles: readonly Role[];
  permissions: readonly string[];
}

const DRAFT = 'soạn, sửa nháp của mình, gửi duyệt';
const PUBLISH = 'duyệt, đăng, hẹn giờ';
const TASK_PROGRESS = 'xem tiến độ';
const ASSIGN = 'giao việc';
const DOCUMENTS = 'đọc tệp gửi kèm, đính vào bài khi được nhờ';

// Thứ tự trong bảng là thứ tự tool đưa cho Claude (cố định, để các lượt cùng vai trò dùng chung bộ nhớ đệm prompt).
export const AGENT_TOOL_RULES = {
  // Bài viết
  list_posts: { mode: 'read', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: 'tra bài' },
  list_categories: { mode: 'read', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: DRAFT },
  get_post_draft: { mode: 'read', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: DRAFT },
  create_post_draft: { mode: 'write', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: DRAFT },
  create_post_with_media: { mode: 'write', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: DRAFT },
  update_post_draft: { mode: 'write', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: DRAFT },
  submit_post_for_review: { mode: 'write', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: DRAFT },
  create_announcement: { mode: 'write', confirm: false, requires: { anyOf: ['post:create'] }, group: 'posts', can: 'soạn thông báo đăng web' },
  // Xác nhận 2 bước (đăng bài: luật `approve` của POST_RULES cần cả post:approve và post:schedule)
  approve_post: { mode: 'write', confirm: true, requires: { allOf: ['post:approve', 'post:schedule'] }, group: 'publish', can: PUBLISH },
  schedule_post: { mode: 'write', confirm: true, requires: { allOf: ['post:approve', 'post:schedule'] }, group: 'publish', can: PUBLISH },
  reschedule_post: { mode: 'write', confirm: true, requires: { anyOf: ['post:schedule'] }, group: 'publish', can: 'dời giờ' },
  unpublish_post: { mode: 'write', confirm: true, requires: { anyOf: ['post:unpublish'] }, group: 'publish', can: 'gỡ bài' },
  create_and_publish_post: {
    mode: 'write',
    confirm: true,
    requires: { allOf: ['post:create', 'post:approve', 'post:schedule'] },
    group: 'publish',
    can: 'viết và đăng luôn',
  },
  create_routine: { mode: 'write', confirm: true, requires: 'staff', group: 'routines', can: 'đặt tác vụ định kỳ (chỉ xem)' },
  // Bước 54: mạng xã hội (Fanpage Facebook, Zalo bán tự động). Service kiểm social:publish.
  draft_social_post: { mode: 'write', confirm: false, requires: { anyOf: ['social:publish'] }, group: 'posts', can: 'bài Facebook/Zalo' },
  schedule_social_post: { mode: 'write', confirm: true, requires: { anyOf: ['social:publish'] }, group: 'posts', can: 'bài Facebook/Zalo' },
  cancel_social_post: { mode: 'write', confirm: true, requires: { anyOf: ['social:publish'] }, group: 'posts', can: 'bài Facebook/Zalo' },
  list_social_posts: { mode: 'read', confirm: false, requires: { anyOf: ['social:publish'] }, group: 'posts', can: 'bài Facebook/Zalo' },
  // Bước 55: lịch dịp lễ (ngày do code tính) cho mọi nhân sự – nhóm riêng "calendar" (hiện là "Khác") vì Quản trị không có
  // tool nhóm nghiệp vụ; hồ sơ trường cho người viết bài mạng xã hội.
  list_occasions: { mode: 'read', confirm: false, requires: 'staff', group: 'calendar', can: 'xem lịch dịp lễ' },
  get_school_profile: { mode: 'read', confirm: false, requires: { anyOf: ['social:publish'] }, group: 'posts', can: 'bài Facebook/Zalo' },
  propose_plan: { mode: 'write', confirm: true, requires: 'plan', group: 'plans', can: 'gộp nhiều việc, xác nhận một lần' },
  // Công việc
  check_deadlines: { mode: 'read', confirm: false, requires: { anyOf: ['task:read:all', 'task:read:own'] }, group: 'tasks', can: 'xem hạn' },
  list_assignees: { mode: 'read', confirm: false, requires: { anyOf: ['task:assign', 'task:read:all'] }, group: 'tasks', can: TASK_PROGRESS },
  list_assignee_groups: { mode: 'read', confirm: false, requires: { anyOf: ['task:assign'] }, group: 'tasks', can: ASSIGN },
  update_task_status: {
    mode: 'write',
    confirm: false,
    requires: { anyOf: ['task:assign', 'task:read:all', 'task:read:own'] },
    group: 'tasks',
    can: 'cập nhật việc của mình',
  },
  create_task: { mode: 'write', confirm: false, requires: { anyOf: ['task:assign'] }, group: 'tasks', can: ASSIGN },
  task_progress: { mode: 'read', confirm: false, requires: { anyOf: ['task:assign', 'task:read:all'] }, group: 'tasks', can: TASK_PROGRESS },
  // Thông báo (gửi chỉ qua kế hoạch), tài liệu gửi kèm (bước 39)
  find_audience: {
    mode: 'read',
    confirm: false,
    requires: { anyOf: ['announcement:send'] },
    group: 'announcements',
    can: 'gửi trong phạm vi được phép',
  },
  read_document: { mode: 'read', confirm: false, requires: { anyOf: ['post:create'] }, group: 'documents', can: DOCUMENTS },
  attach_document: { mode: 'write', confirm: false, requires: { anyOf: ['post:create'] }, group: 'documents', can: DOCUMENTS },
  // Hệ thống, thời khoá biểu, thư viện
  get_system_status: { mode: 'read', confirm: false, requires: { anyOf: ['system:read'] }, group: 'system', can: 'xem tình trạng hệ thống' },
  // summarizeDay đọc bài hẹn đăng qua PostsService.list (cần post:create).
  summarize_day: { mode: 'read', confirm: false, requires: { anyOf: ['post:create'] }, group: 'tasks', can: 'tóm tắt ngày' },
  // Giáo viên không có quyền thời khoá biểu riêng: service lấy lịch theo hồ sơ giáo viên/lớp học, nên mọi nhân sự đều được
  // đưa tool; khối "Bạn giúp được gì" chỉ ghi khi người đó thật sự có lịch để xem (capabilities.ts).
  get_timetable: {
    mode: 'read',
    confirm: false,
    requires: 'staff',
    group: 'timetable',
    can: 'xem thời khoá biểu của bạn (khi có lịch dạy) hoặc toàn trường (khi được phân quyền)',
  },
  find_substitutes: { mode: 'read', confirm: false, requires: { anyOf: ['timetable:read'] }, group: 'timetable', can: 'tìm người dạy thay' },
  explain_timetable_gaps: {
    mode: 'read',
    confirm: false,
    requires: { anyOf: ['timetable:manage'] },
    group: 'timetable',
    can: 'giải thích tiết chưa xếp',
  },
  search_library: { mode: 'read', confirm: false, requires: 'staff', group: 'library', can: 'tìm tài liệu Thư viện số' },
  // Bước 42: trang người dùng đang xem (service tự kiểm quyền, không quyền và không tồn tại trả cùng một câu).
  get_current_page: { mode: 'read', confirm: false, requires: 'staff', group: 'page', can: 'đọc trang đang mở' },
} as const satisfies Record<string, AgentToolRule>;

export type AgentToolName = keyof typeof AGENT_TOOL_RULES;
export const AGENT_TOOL_NAMES = Object.keys(AGENT_TOOL_RULES) as AgentToolName[];

export const isAgentToolName = (name: string): name is AgentToolName => Object.hasOwn(AGENT_TOOL_RULES, name);

// Nhân sự = có vai trò và không phải chỉ học sinh. Khách (WEBSITE_VISITOR) và trợ lý thư viện (SCOUT_ACTOR) không vai trò.
export const isStaffSubject = (s: RuleSubject): boolean => s.roles.length > 0 && s.roles.some((r) => r !== 'STUDENT');

export function meetsRequirement(permissions: readonly string[], req: PermissionRequirement): boolean {
  return 'anyOf' in req ? req.anyOf.some((p) => permissions.includes(p)) : req.allOf.every((p) => permissions.includes(p));
}

// Loại bước kế hoạch người dùng làm được (theo đúng quyền mà hàm xem trước của service kiểm).
export function planStepKindsFor(s: RuleSubject): PlanStepKind[] {
  if (!isStaffSubject(s)) return [];
  return PLAN_STEP_KINDS.filter((k) => meetsRequirement(s.permissions, PLAN_STEP_REQUIRES[k]));
}

export function toolAllowed(s: RuleSubject, name: AgentToolName): boolean {
  if (!isStaffSubject(s)) return false;
  const req: ToolRequirement = AGENT_TOOL_RULES[name].requires;
  if (req === 'staff') return true;
  if (req === 'plan') return planStepKindsFor(s).length > 0;
  return meetsRequirement(s.permissions, req);
}

// Tên tool người dùng được đưa, theo thứ tự cố định của bảng.
export function allowedToolNames(s: RuleSubject): AgentToolName[] {
  return AGENT_TOOL_NAMES.filter((name) => toolAllowed(s, name));
}

// Lọc + sắp xếp bộ tool provider dựng ra: bỏ tool người dùng không đủ quyền; tool chưa có trong bảng cũng bỏ (an toàn khi
// quên khai) và báo qua `onUnknown` để ghi log lỗi.
export function offeredTools<T extends { name: string }>(s: RuleSubject, tools: T[], onUnknown?: (name: string) => void): T[] {
  const allowed = new Set<string>(allowedToolNames(s));
  for (const t of tools) if (!isAgentToolName(t.name)) onUnknown?.(t.name);
  const order = (t: T) => AGENT_TOOL_NAMES.indexOf(t.name as AgentToolName);
  return tools.filter((t) => allowed.has(t.name)).sort((a, b) => order(a) - order(b));
}

// Tương thích code cũ (bước 38): chế độ đọc/ghi sinh từ bảng.
export const AGENT_TOOL_MODES = Object.fromEntries(AGENT_TOOL_NAMES.map((n) => [n, AGENT_TOOL_RULES[n].mode])) as {
  [K in AgentToolName]: (typeof AGENT_TOOL_RULES)[K]['mode'];
};
