import { AGENT_TOOL_LABELS, PERMISSIONS, PLAN_STEP_KINDS, ROLE_PERMISSIONS, type Role } from '@pvh/shared';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AgentPlansAgentTools, planToolDescription } from '../agent-plans/agent-plans.agent-tools.js';
import { PLAN_STEP_REQUIRES } from '../agent-plans/plan-steps.js';
import { SCOUT_ACTOR } from '../library-scout/library-scout.service.js';
import { TOOL_PROVIDERS } from './agent-tool-providers.js';
import {
  AGENT_TOOL_MODES,
  AGENT_TOOL_NAMES,
  AGENT_TOOL_RULES,
  allowedToolNames,
  offeredTools,
  planStepKindsFor,
  type AgentToolName,
} from './agent-tool-rules.js';
import type { AgentToolProvider } from './agent-tool.js';

const asRole = (role: Role, extra: Partial<AuthUser> = {}): AuthUser => ({
  id: '1',
  email: 'x@pvh.edu.vn',
  fullName: 'Người thử',
  roles: [role],
  permissions: [...ROLE_PERMISSIONS[role]],
  mustChangePassword: false,
  ...extra,
});

// Dựng tool như AgentService (provider không cần Nest lúc dựng).
function providerTools(user: AuthUser) {
  return TOOL_PROVIDERS.flatMap((Provider) =>
    new (Provider as unknown as new (...args: unknown[]) => AgentToolProvider)({}, {}, {}, {}).buildTools({ user, channel: 'web' }),
  );
}

// Bảng mong đợi VIẾT TAY theo ROLE_PERMISSIONS (đổi quyền vai trò thì phải sửa bảng này có chủ đích).
const DRAFTING: AgentToolName[] = [
  'list_posts',
  'list_categories',
  'get_post_draft',
  'create_post_draft',
  'create_post_with_media',
  'update_post_draft',
  'submit_post_for_review',
  'create_announcement',
  'read_document',
  'attach_document',
  'summarize_day',
];
const PUBLISHING: AgentToolName[] = ['approve_post', 'schedule_post', 'reschedule_post', 'unpublish_post', 'create_and_publish_post'];
const EVERY_STAFF: AgentToolName[] = ['create_routine', 'get_timetable', 'search_library', 'list_occasions', 'get_current_page'];
// Bước 54: social:publish (BGH, Biên tập).
const SOCIAL: AgentToolName[] = ['draft_social_post', 'schedule_social_post', 'cancel_social_post', 'list_social_posts', 'get_school_profile'];
const EXPECTED: Record<Role, AgentToolName[]> = {
  ADMIN: [...EVERY_STAFF, 'get_system_status'],
  PRINCIPAL: [...AGENT_TOOL_NAMES],
  EDITOR: [...DRAFTING, ...PUBLISHING, ...EVERY_STAFF, ...SOCIAL, 'propose_plan', 'check_deadlines', 'list_assignees', 'update_task_status', 'task_progress'],
  LIBRARIAN: [...EVERY_STAFF],
  TEACHER: [...DRAFTING, ...EVERY_STAFF, 'propose_plan', 'check_deadlines', 'update_task_status', 'find_audience'],
  STUDENT: [],
};

describe('bảng quy tắc tool (bước 47)', () => {
  it('mọi tool provider dựng ra có đúng một mục trong AGENT_TOOL_RULES và ngược lại (quên khai → đỏ)', () => {
    const names = providerTools(asRole('PRINCIPAL', { permissions: [...PERMISSIONS] })).map((t) => t.name);
    expect([...names].sort()).toEqual([...AGENT_TOOL_NAMES].sort());
    expect(new Set(names).size).toBe(names.length);
  });

  it('mọi mục có nhãn tiếng Việt, câu mô tả, quyền hợp lệ; chế độ cũ sinh từ bảng', () => {
    for (const name of AGENT_TOOL_NAMES) {
      const rule = AGENT_TOOL_RULES[name];
      expect(AGENT_TOOL_LABELS[name], name).toBeTruthy();
      expect(rule.can.trim().length, name).toBeGreaterThan(3);
      expect(AGENT_TOOL_MODES[name]).toBe(rule.mode);
      if (typeof rule.requires === 'object') {
        const perms = 'anyOf' in rule.requires ? rule.requires.anyOf : rule.requires.allOf;
        expect(perms.length, name).toBeGreaterThan(0);
        for (const p of perms) expect(PERMISSIONS, `${name}: ${p}`).toContain(p);
      }
      // Tool chờ xác nhận luôn là ghi; tool ghi không bao giờ chỉ đọc.
      if (rule.confirm) expect(rule.mode, name).toBe('write');
    }
    expect(AGENT_TOOL_NAMES.filter((n) => AGENT_TOOL_RULES[n].confirm).sort()).toEqual(
      ['approve_post', 'schedule_post', 'reschedule_post', 'unpublish_post', 'create_and_publish_post', 'create_routine', 'propose_plan', 'schedule_social_post', 'cancel_social_post'].sort(),
    );
  });

  it.each(Object.entries(EXPECTED))('vai trò %s được đưa đúng bộ tool mong đợi', (role, expected) => {
    const names = allowedToolNames(asRole(role as Role));
    expect([...names].sort()).toEqual([...expected].sort());
  });

  it('giáo viên không có tool duyệt, giao việc, dạy thay; biên tập không giao việc; ADMIN không tool nghiệp vụ', () => {
    const teacher = allowedToolNames(asRole('TEACHER'));
    for (const n of ['approve_post', 'create_task', 'find_substitutes'] as const) expect(teacher).not.toContain(n);
    expect(teacher).toContain('create_post_with_media');
    const editor = allowedToolNames(asRole('EDITOR'));
    expect(editor).toContain('approve_post');
    expect(editor).not.toContain('create_task');
    const admin = allowedToolNames(asRole('ADMIN'));
    expect(admin).toContain('get_system_status');
    for (const n of admin) expect(['posts', 'publish', 'tasks', 'announcements', 'plans']).not.toContain(AGENT_TOOL_RULES[n].group);
    expect(admin).not.toContain('find_substitutes');
  });

  it('học sinh, khách (không vai trò) và trợ lý thư viện không có tool nhân sự', () => {
    expect(allowedToolNames(asRole('STUDENT'))).toEqual([]);
    // Học sinh có thêm quyền lạ vẫn không được đưa tool nhân sự.
    expect(allowedToolNames(asRole('STUDENT', { permissions: [...PERMISSIONS] }))).toEqual([]);
    expect(allowedToolNames({ roles: [], permissions: [...PERMISSIONS] })).toEqual([]);
    expect(allowedToolNames(SCOUT_ACTOR)).toEqual([]);
    expect(providerTools(asRole('STUDENT')).filter((t) => t.name === 'propose_plan')).toEqual([]);
  });

  it('offeredTools: bỏ tool không đủ quyền, bỏ + báo tool chưa khai, sắp theo thứ tự cố định của bảng', () => {
    const onUnknown = vi.fn();
    const tools = [{ name: 'get_current_page' }, { name: 'tool_la' }, { name: 'approve_post' }, { name: 'list_posts' }];
    const out = offeredTools(asRole('TEACHER'), tools, onUnknown);
    expect(out.map((t) => t.name)).toEqual(['list_posts', 'get_current_page']);
    expect(onUnknown).toHaveBeenCalledWith('tool_la');
    // Thứ tự không phụ thuộc thứ tự provider trả về (cùng vai trò → cùng prompt, dùng chung bộ nhớ đệm).
    const shuffled = providerTools(asRole('EDITOR')).reverse();
    expect(offeredTools(asRole('EDITOR'), shuffled).map((t) => t.name)).toEqual(allowedToolNames(asRole('EDITOR')));
  });
});

describe('propose_plan theo quyền (bước 47)', () => {
  it('PLAN_STEP_REQUIRES đủ mọi loại bước, quyền hợp lệ', () => {
    expect(Object.keys(PLAN_STEP_REQUIRES).sort()).toEqual([...PLAN_STEP_KINDS].sort());
    for (const req of Object.values(PLAN_STEP_REQUIRES)) {
      for (const p of 'anyOf' in req ? req.anyOf : req.allOf) expect(PERMISSIONS).toContain(p);
    }
  });

  it('loại bước theo vai trò; không còn loại nào thì không có propose_plan', () => {
    expect(planStepKindsFor(asRole('PRINCIPAL'))).toEqual([...PLAN_STEP_KINDS]);
    expect(planStepKindsFor(asRole('TEACHER'))).toEqual(['send_announcement', 'create_post_draft', 'submit_post']);
    expect(planStepKindsFor(asRole('EDITOR'))).toEqual(['create_event', 'create_post_draft', 'submit_post', 'schedule_post', 'share_to_social']);
    expect(planStepKindsFor(asRole('ADMIN'))).toEqual([]);
    expect(planStepKindsFor(asRole('LIBRARIAN'))).toEqual([]);
    expect(new AgentPlansAgentTools({} as never).buildTools({ user: asRole('LIBRARIAN'), channel: 'web' })).toEqual([]);
  });

  it('mô tả và schema của giáo viên chỉ liệt kê loại bước giáo viên làm được', () => {
    const [tool] = new AgentPlansAgentTools({} as never).buildTools({ user: asRole('TEACHER'), channel: 'web' });
    expect(tool.name).toBe('propose_plan');
    for (const k of ['send_announcement', 'create_post_draft', 'submit_post']) expect(tool.description).toContain(`- ${k}:`);
    for (const k of ['create_event', 'create_task', 'schedule_post', 'remind_task', 'record_absence', 'create_substitution']) {
      expect(tool.description).not.toContain(`- ${k}:`);
    }
    const steps = (tool.inputSchema as { steps: { safeParse: (v: unknown) => { success: boolean } } }).steps;
    const ok = { kind: 'submit_post', postId: '12' };
    const event = { kind: 'create_event', title: 'Họp', startAt: '2026-11-20T18:00:00+07:00', endAt: '2026-11-20T19:00:00+07:00' };
    expect(steps.safeParse([ok]).success).toBe(true);
    expect(steps.safeParse([event]).success).toBe(false);
    // Một loại bước vẫn dựng được schema (không cần union).
    expect(planToolDescription(['create_task'])).toContain('- create_task:');
  });
});
