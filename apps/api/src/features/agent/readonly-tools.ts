import type { AgentTool } from './agent-tool.js';

// Bước 38 – chế độ CHỈ ĐỌC (tác vụ định kỳ): tool được dùng phải vừa nằm trong danh sách viết tay dưới đây, vừa có
// `readOnlyHint`. Gắn nhầm cờ cho một tool ghi không làm nó lọt vào routine; tool mới chưa khai báo ở AGENT_TOOL_MODES
// thì bị loại (và unit test `readonly-tools.spec.ts` đỏ cho tới khi khai báo).
export const AGENT_TOOL_MODES = {
  // Bài viết
  list_posts: 'read',
  list_categories: 'read',
  get_post_draft: 'read',
  create_post_draft: 'write',
  create_post_with_media: 'write',
  update_post_draft: 'write',
  submit_post_for_review: 'write',
  create_announcement: 'write',
  // Xác nhận 2 bước
  approve_post: 'write',
  schedule_post: 'write',
  reschedule_post: 'write',
  unpublish_post: 'write',
  create_and_publish_post: 'write',
  create_routine: 'write',
  propose_plan: 'write',
  // Công việc
  check_deadlines: 'read',
  list_assignees: 'read',
  list_assignee_groups: 'read',
  update_task_status: 'write',
  create_task: 'write',
  task_progress: 'read',
  // Thông báo, tài liệu gửi kèm (bước 39)
  find_audience: 'read',
  read_document: 'read',
  attach_document: 'write',
  // Hệ thống, thời khoá biểu, thư viện
  get_system_status: 'read',
  summarize_day: 'read',
  get_timetable: 'read',
  find_substitutes: 'read',
  explain_timetable_gaps: 'read',
  search_library: 'read',
  // Bước 42: trang người dùng đang xem (chỉ đọc, service tự kiểm quyền).
  get_current_page: 'read',
} as const satisfies Record<string, 'read' | 'write'>;

// Bước 41: tool dựng riêng theo từng lượt cho học sinh ("Hỏi bài") và khách trên website ("Hỏi nhà trường"). Không thuộc
// provider nào nên không bao giờ lọt vào bộ tool của nhân sự; tất cả CHỈ ĐỌC (readonly-tools.spec.ts kiểm).
export const ASSIST_TOOL_NAMES = {
  // Học sinh còn có get_current_page (chỉ loại tài liệu thư viện) – tool chung với nhân sự, khai ở AGENT_TOOL_MODES.
  study: ['search_my_library'],
  public: ['search_school_news', 'list_school_events', 'get_admission_info', 'get_school_contact'],
} as const;

// Bước 44: tool của trợ lý tìm tài liệu (chỉ chạy nền ở features/library-scout, không bao giờ vào bộ tool của nhân sự, học
// sinh hay khách). WebSearch là tool phía máy chủ của SDK (giới hạn tên miền, kiểm ở canUseTool); không có WebFetch.
// propose_candidate là thao tác tạo bản ghi duy nhất; report_superseded chỉ ẩn văn bản chỉ đạo khi code kiểm được câu trích.
export const SCOUT_TOOL_NAMES = [
  'WebSearch',
  'fetch_source_page',
  'list_library_gaps',
  'check_duplicate',
  'propose_candidate',
  'report_superseded',
] as const;

export type AgentToolName = keyof typeof AGENT_TOOL_MODES;

export const READONLY_TOOL_NAMES: readonly string[] = Object.entries(AGENT_TOOL_MODES)
  .filter(([, mode]) => mode === 'read')
  .map(([name]) => name);

export function readonlyTools(tools: AgentTool[]): AgentTool[] {
  return tools.filter((t) => READONLY_TOOL_NAMES.includes(t.name) && t.annotations?.readOnlyHint === true);
}
