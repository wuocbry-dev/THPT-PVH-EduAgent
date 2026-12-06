import { ROLE_NAMES, ROLE_PERMISSIONS, ROLES, type PlanStepKind, type Role } from '@pvh/shared';
import { PLAN_STEP_REQUIRES } from '../../agent-plans/plan-steps.js';
import {
  AGENT_TOOL_NAMES,
  AGENT_TOOL_RULES,
  meetsRequirement,
  planStepKindsFor,
  TOOL_GROUPS,
  type AgentToolName,
  type PermissionRequirement,
  type RuleSubject,
  type ToolGroup,
} from '../agent-tool-rules.js';

// Bước 47 – khối "Bạn giúp được gì" trong prompt nhân sự: AI biết người hỏi LÀM ĐƯỢC gì (theo đúng bộ tool được đưa) và
// KHÔNG làm được gì, ai làm được (theo vai trò), để trả lời ngay thay vì gọi thử tool. Hàm thuần, unit test ở
// capabilities.spec.ts. Chỉ có tên vai trò – không bao giờ tên người, tên tool, tên quyền kỹ thuật hay đường dẫn tệp.

export const CAPABILITY_BLOCK_MAX = 700;

// Nhóm nhỏ gộp vào một dòng "Khác" cho gọn.
const GROUP_TITLES: Record<ToolGroup, string> = {
  posts: 'Bài viết',
  publish: 'Đăng bài (bấm xác nhận)',
  tasks: 'Công việc',
  announcements: 'Thông báo',
  documents: 'Tài liệu',
  plans: 'Kế hoạch',
  timetable: 'Thời khoá biểu',
  library: 'Khác',
  system: 'Khác',
  routines: 'Khác',
  calendar: 'Khác',
  page: 'Khác',
};

// Loại bước chỉ có trong kế hoạch (không có tool riêng): ghi vào nhóm tương ứng khi người dùng được đưa propose_plan.
const PLAN_ONLY: Partial<Record<PlanStepKind, { group: ToolGroup; phrase: string }>> = {
  create_event: { group: 'plans', phrase: 'tạo sự kiện trên lịch' },
  remind_task: { group: 'tasks', phrase: 'nhắc người chưa xong' },
  record_absence: { group: 'timetable', phrase: 'ghi nghỉ, xếp dạy thay' },
  create_substitution: { group: 'timetable', phrase: 'ghi nghỉ, xếp dạy thay' },
};

// Việc KHÔNG làm được qua trợ lý khi thiếu quyền, kèm vai trò làm được (tính từ ROLE_PERMISSIONS nên đổi quyền thì tự đổi).
// Chỉ việc nghiệp vụ người dùng hay nhờ; việc hệ thống (tình trạng máy chủ…) không liệt kê cho người không có quyền.
export const CANNOT_LINES: readonly { label: string; requires: PermissionRequirement }[] = [
  { label: 'Soạn bài viết', requires: { anyOf: ['post:create'] } },
  { label: 'Duyệt, đăng, hẹn giờ hoặc gỡ bài', requires: { allOf: ['post:approve', 'post:schedule'] } },
  { label: 'Tạo sự kiện trên lịch', requires: PLAN_STEP_REQUIRES.create_event },
  { label: 'Gửi thông báo', requires: PLAN_STEP_REQUIRES.send_announcement },
  { label: 'Giao việc, nhắc việc', requires: PLAN_STEP_REQUIRES.create_task },
  { label: 'Sắp người dạy thay', requires: PLAN_STEP_REQUIRES.create_substitution },
];

// Vai trò (nhân sự) làm được một việc, theo bảng quyền mặc định: "A", "A hoặc B", "A, B hoặc C".
export function rolesAbleTo(req: PermissionRequirement): string {
  const names = ROLES.filter((r) => r !== 'STUDENT' && meetsRequirement(ROLE_PERMISSIONS[r], req)).map((r) => ROLE_NAMES[r]);
  if (names.length <= 1) return names[0] ?? 'không vai trò nào';
  return `${names.slice(0, -1).join(', ')} hoặc ${names[names.length - 1]}`;
}

export const roleNames = (roles: readonly Role[]): string =>
  ROLES.filter((r) => roles.includes(r))
    .map((r) => ROLE_NAMES[r])
    .join(', ') || 'chưa có vai trò';

// Câu cho một tool trong khối; null = không ghi (vd. thời khoá biểu với người không có lịch để xem).
function phraseFor(name: AgentToolName, s: RuleSubject): string | null {
  if (name === 'get_timetable') {
    // Mọi nhân sự được đưa tool, nhưng chỉ ghi khi người đó thật sự có lịch để xem (không hứa sai với ADMIN, thủ thư…).
    if (s.permissions.includes('timetable:read')) return 'xem toàn trường';
    if (s.roles.includes('TEACHER')) return 'xem lịch dạy của bạn';
    return null;
  }
  // Bước 55: người có quyền mạng xã hội đã có dòng "bài Facebook/Zalo" (gồm cả lịch dịp lễ) → không thêm chữ.
  if (name === 'list_occasions' && s.permissions.includes('social:publish')) return null;
  return AGENT_TOOL_RULES[name].can;
}

// `toolNames`: tên tool THẬT SỰ được đưa cho lượt này (sau lọc quyền, công tắc, chế độ chỉ đọc); tên lạ bị bỏ qua.
export function capabilityBlock(s: RuleSubject, toolNames: readonly string[]): string {
  const offered = new Set(toolNames);
  const byTitle = new Map<string, string[]>();
  const add = (group: ToolGroup, phrase: string | null) => {
    if (!phrase) return;
    const list = byTitle.get(GROUP_TITLES[group]) ?? [];
    if (!list.includes(phrase)) list.push(phrase);
    byTitle.set(GROUP_TITLES[group], list);
  };
  for (const group of TOOL_GROUPS) {
    for (const name of AGENT_TOOL_NAMES) if (offered.has(name) && AGENT_TOOL_RULES[name].group === group) add(group, phraseFor(name, s));
    if (offered.has('propose_plan')) {
      for (const kind of planStepKindsFor(s)) if (PLAN_ONLY[kind]?.group === group) add(group, PLAN_ONLY[kind]!.phrase);
    }
  }
  const can = [...byTitle].map(([title, phrases]) => `- ${title}: ${phrases.join('; ')}.`);
  const cannot = CANNOT_LINES.filter((c) => !meetsRequirement(s.permissions, c.requires)).map((c) => `- ${c.label}: ${rolesAbleTo(c.requires)}.`);
  return [
    'BẠN GIÚP ĐƯỢC (theo quyền):',
    ...(can.length ? can : ['- Chỉ trả lời, hướng dẫn dùng trang web.']),
    ...(cannot.length ? ['KHÔNG LÀM ĐƯỢC (vai trò làm được):', ...cannot] : []),
  ].join('\n');
}
