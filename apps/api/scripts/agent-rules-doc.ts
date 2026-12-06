// In bảng quy tắc tool và bảng vai trò × tool của Trợ lý AI nhân sự (bước 47), sinh từ code – nguồn duy nhất là
// AGENT_TOOL_RULES (agent-tool-rules.ts), PLAN_STEP_REQUIRES (plan-steps.ts) và ROLE_PERMISSIONS (@pvh/shared):
//   pnpm --filter api agent:rules-doc
// Có docs/15-quy-tac-ai.md thì thay đoạn giữa <!-- rules:start --> và <!-- rules:end --> (mục 3–4); không có thì chỉ in ra.
// Không nằm trong `pnpm test` (thư mục docs không commit).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLAN_STEP_KIND_NAMES, PLAN_STEP_KINDS, ROLE_NAMES, ROLE_PERMISSIONS, ROLES } from '@pvh/shared';
import { PLAN_STEP_REQUIRES } from '../src/features/agent-plans/plan-steps.js';
import {
  AGENT_TOOL_NAMES,
  AGENT_TOOL_RULES,
  allowedToolNames,
  meetsRequirement,
  planStepKindsFor,
  type ToolGroup,
  type ToolRequirement,
} from '../src/features/agent/agent-tool-rules.js';
import { CANNOT_LINES, rolesAbleTo } from '../src/features/agent/prompts/capabilities.js';

const START = '<!-- rules:start -->';
const END = '<!-- rules:end -->';

const GROUP_NAMES: Record<ToolGroup, string> = {
  posts: 'Bài viết',
  publish: 'Đăng bài',
  tasks: 'Công việc',
  announcements: 'Thông báo',
  documents: 'Tài liệu gửi kèm',
  plans: 'Kế hoạch',
  timetable: 'Thời khoá biểu',
  library: 'Thư viện',
  system: 'Hệ thống',
  routines: 'Tác vụ định kỳ',
  calendar: 'Lịch dịp lễ',
  page: 'Trang đang xem',
};

const code = (s: string) => `\`${s}\``;
function requirement(req: ToolRequirement): string {
  if (req === 'staff') return 'mọi nhân sự (phạm vi do service lọc)';
  if (req === 'plan') return 'còn ít nhất một loại bước kế hoạch';
  return 'anyOf' in req ? req.anyOf.map(code).join(' hoặc ') : req.allOf.map(code).join(' + ');
}

function toolTable(): string {
  const rows = AGENT_TOOL_NAMES.map((name) => {
    const r = AGENT_TOOL_RULES[name];
    return `| ${code(name)} | ${GROUP_NAMES[r.group]} | ${r.mode === 'read' ? 'đọc' : 'ghi'} | ${r.confirm ? 'có' : ''} | ${requirement(r.requires)} | ${r.can} |`;
  });
  const steps = PLAN_STEP_KINDS.map((k) => `| ${code(k)} | ${PLAN_STEP_KIND_NAMES[k]} | ${requirement(PLAN_STEP_REQUIRES[k])} |`);
  return [
    '## 3. Tool của Trợ lý AI nhân sự và quyền cần có',
    '',
    `*Sinh từ code bằng \`pnpm --filter api agent:rules-doc\` (nguồn: \`AGENT_TOOL_RULES\` ở \`features/agent/agent-tool-rules.ts\`, \`PLAN_STEP_REQUIRES\` ở \`features/agent-plans/plan-steps.ts\`). Đừng sửa tay đoạn này.*`,
    '',
    '"Quyền để được đưa" là điều kiện `buildTools` dùng để **đưa** tool cho người hỏi (lớp 2). Service vẫn kiểm quyền như cũ (lớp 3); bảng chỉ để AI không thấy tool vô ích. Thứ tự dòng là thứ tự tool đưa cho Claude.',
    '',
    '| Tool | Nhóm | Đọc/ghi | Xác nhận 2 bước | Quyền để được đưa | Câu trong khối "Bạn giúp được gì" |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    `Tổng: ${AGENT_TOOL_NAMES.length} tool. Loại bước của \`propose_plan\` (mô tả và schema của mỗi người chỉ có loại họ làm được; \`AgentPlansService.propose\` vẫn kiểm từng bước):`,
    '',
    '| Loại bước | Tên | Quyền |',
    '|---|---|---|',
    ...steps,
    '',
    '**Không có tool nào** cho: điểm, rèn luyện, tổng kết, danh sách/hồ sơ học sinh, người dùng và phân quyền, cấu hình, xoá vĩnh viễn, gửi email, liên hệ của người ngoài.',
  ].join('\n');
}

function roleTable(): string {
  const staff = ROLES.filter((r) => r !== 'STUDENT');
  const rows = staff.map((role) => {
    const s = { roles: [role], permissions: [...ROLE_PERMISSIONS[role]] };
    const tools = allowedToolNames(s);
    const kinds = planStepKindsFor(s);
    const cannot = CANNOT_LINES.filter((c) => !meetsRequirement(s.permissions, c.requires)).map((c) => `${c.label} (${rolesAbleTo(c.requires)})`);
    return `| ${ROLE_NAMES[role]} | ${tools.length} | ${tools.map(code).join(', ') || '–'} | ${kinds.map((k) => PLAN_STEP_KIND_NAMES[k]).join(', ') || '–'} | ${cannot.join('; ') || '–'} |`;
  });
  return [
    '## 4. Vai trò × tool được đưa (tính bằng `allowedToolNames` theo `ROLE_PERMISSIONS`)',
    '',
    '*Sinh từ code, đừng sửa tay. Quyền thật của từng người đọc từ `role_permissions` mỗi lượt, nên quản trị đổi quyền vai trò thì bộ tool đổi theo ngay.*',
    '',
    '| Vai trò | Số tool | Tool được đưa | Loại bước kế hoạch | Không làm được qua trợ lý (vai trò làm được) |',
    '|---|---|---|---|---|',
    ...rows,
    `| ${ROLE_NAMES.STUDENT} | 0 | – (Trợ lý AI nhân sự trả 403; dùng "Hỏi bài": \`search_my_library\` + \`get_current_page\` chỉ tài liệu thư viện) | – | Mọi việc của nhân sự |`,
    '| Khách (`WEBSITE_VISITOR`) | 0 | – ("Hỏi nhà trường": `search_school_news`, `list_school_events`, `get_admission_info`, `get_school_contact`) | – | Mọi dữ liệu trong cổng |',
    '| Trợ lý thư viện (`SCOUT_ACTOR`) | 0 | – (chỉ `SCOUT_TOOL_NAMES`, chạy nền) | – | – |',
    '',
    'Khối "Bạn giúp được gì" trong prompt nhân sự (`prompts/capabilities.ts`) dựng từ đúng các bảng trên: người dùng nhờ việc ngoài khối thì AI trả lời ngay là không có quyền và vai trò làm được, không gọi thử tool. Tác vụ định kỳ chỉ có các tool đọc trong danh sách của chủ (quyền đọc lại lúc chạy).',
  ].join('\n');
}

const section = `${toolTable()}\n\n${roleTable()}\n`;
const docPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/15-quy-tac-ai.md');
if (!existsSync(docPath)) {
  console.log(section);
} else {
  const doc = readFileSync(docPath, 'utf8');
  const a = doc.indexOf(START);
  const b = doc.indexOf(END);
  if (a < 0 || b < a) {
    console.log(section);
    console.error(`Không thấy ${START} … ${END} trong docs/15-quy-tac-ai.md: chỉ in ra, không ghi.`);
    process.exit(1);
  }
  writeFileSync(docPath, `${doc.slice(0, a + START.length)}\n${section}${doc.slice(b)}`, 'utf8');
  console.log(`Đã cập nhật mục 3–4 của docs/15-quy-tac-ai.md (${AGENT_TOOL_NAMES.length} tool, ${ROLES.length - 1} vai trò nhân sự).`);
}
