import type { AgentTool } from './agent-tool.js';
import { AGENT_TOOL_MODES } from './agent-tool-rules.js';

// Bước 38 – chế độ CHỈ ĐỌC (tác vụ định kỳ): tool được dùng phải vừa là `read` trong bảng quy tắc (bước 47:
// AGENT_TOOL_RULES ở agent-tool-rules.ts, nguồn duy nhất), vừa có `readOnlyHint`. Gắn nhầm cờ cho một tool ghi không làm
// nó lọt vào routine; tool chưa khai trong bảng thì bị loại (và unit test đỏ cho tới khi khai).
export { AGENT_TOOL_MODES, type AgentToolName } from './agent-tool-rules.js';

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

export const READONLY_TOOL_NAMES: readonly string[] = Object.entries(AGENT_TOOL_MODES)
  .filter(([, mode]) => mode === 'read')
  .map(([name]) => name);

export function readonlyTools(tools: AgentTool[]): AgentTool[] {
  return tools.filter((t) => READONLY_TOOL_NAMES.includes(t.name) && t.annotations?.readOnlyHint === true);
}
