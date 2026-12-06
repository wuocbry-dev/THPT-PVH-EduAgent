import { ROLE_PERMISSIONS } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../../common/types/auth-user.js';
import { TOOL_PROVIDERS } from './agent-tool-providers.js';
import type { AgentToolProvider } from './agent-tool.js';
import { publicTools } from '../public-assistant/public-tools.js';
import { studyTools } from '../study/study-tools.js';
import { AGENT_TOOL_MODES, ASSIST_TOOL_NAMES, readonlyTools } from './readonly-tools.js';

// Danh sách VIẾT TAY các tool tác vụ định kỳ được dùng (bước 38). Thêm tool đọc mới thì phải thêm ở đây VÀ ở
// AGENT_TOOL_MODES; tool ghi không bao giờ được xuất hiện ở đây.
const EXPECTED_READONLY = [
  'check_deadlines',
  'explain_timetable_gaps',
  'find_audience',
  'find_substitutes',
  'get_current_page',
  'get_post_draft',
  'get_school_profile',
  'get_system_status',
  'get_timetable',
  'list_assignee_groups',
  'list_assignees',
  'list_categories',
  'list_occasions',
  'list_posts',
  'list_social_posts',
  'read_document',
  'search_library',
  'summarize_day',
  'task_progress',
];

// Bước 47: provider tự bỏ tool người dùng không dùng được (vd. propose_plan khi không còn loại bước nào) → dựng bằng BGH đủ quyền.
const user: AuthUser = { id: '1', email: 'x@pvh.edu.vn', fullName: 'X', roles: ['PRINCIPAL'], permissions: [...ROLE_PERMISSIONS.PRINCIPAL], mustChangePassword: false };

// Dựng tool không cần Nest: handler chỉ dùng service khi được gọi, không lúc dựng.
function allTools() {
  return TOOL_PROVIDERS.flatMap((Provider) => {
    const provider = new (Provider as unknown as new (...args: unknown[]) => AgentToolProvider)({}, {}, {}, {});
    return provider.buildTools({ user, channel: 'telegram' });
  });
}

describe('chế độ chỉ đọc của tác vụ định kỳ', () => {
  it('mọi tool của agent đều được khai báo đọc/ghi ở AGENT_TOOL_MODES (tool mới quên khai báo → đỏ)', () => {
    const names = allTools().map((t) => t.name).sort();
    expect(names).toEqual(Object.keys(AGENT_TOOL_MODES).sort());
  });

  it('tập tool chạy được ở chế độ readonly đúng bằng danh sách viết tay', () => {
    expect(readonlyTools(allTools()).map((t) => t.name).sort()).toEqual([...EXPECTED_READONLY].sort());
  });

  it('gắn nhầm cờ readOnlyHint cho tool ghi cũng không lọt vào chế độ readonly', () => {
    const tools = allTools().map((t) => ({ ...t, annotations: { ...t.annotations, readOnlyHint: true } }));
    const names = readonlyTools(tools).map((t) => t.name);
    for (const write of ['create_task', 'update_task_status', 'create_post_draft', 'approve_post', 'create_routine', 'create_announcement', 'propose_plan', 'attach_document']) {
      expect(names).not.toContain(write);
    }
    expect(names.sort()).toEqual([...EXPECTED_READONLY].sort());
  });

  it('tool không có cờ readOnlyHint cũng bị loại dù nằm trong danh sách đọc', () => {
    const tools = allTools().map((t) => (t.name === 'list_posts' ? { ...t, annotations: {} } : t));
    expect(readonlyTools(tools).map((t) => t.name)).not.toContain('list_posts');
  });
});

describe('tool của học sinh và khách trên website (bước 41)', () => {
  it('đúng danh sách khai báo, tất cả chỉ đọc, không trùng tên tool của nhân sự', () => {
    const viewer = { userId: '1', manage: false, staff: false, student: null };
    const study = studyTools(viewer, {} as never);
    const pub = publicTools({} as never, {} as never);
    expect(study.map((t) => t.name)).toEqual([...ASSIST_TOOL_NAMES.study]);
    expect(pub.map((t) => t.name)).toEqual([...ASSIST_TOOL_NAMES.public]);
    for (const t of [...study, ...pub]) expect(t.annotations?.readOnlyHint).toBe(true);
    const staff = Object.keys(AGENT_TOOL_MODES);
    for (const name of [...ASSIST_TOOL_NAMES.study, ...ASSIST_TOOL_NAMES.public]) expect(staff).not.toContain(name);
  });
});
