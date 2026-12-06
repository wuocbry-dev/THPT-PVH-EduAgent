// Bước 42 – chatbot trợ lý: khung chat dùng chung (nhân sự / học sinh / khách), chữ chạy qua SSE, ngữ cảnh trang, gợi ý,
// lệnh nhanh, đánh giá 👍/👎. Lịch sử trò chuyện CHỈ lưu trong trình duyệt (sessionStorage); máy chủ không lưu nội dung.
import type { AgentActionDto } from './agent.js';
import type { Permission } from './roles.js';

export const ASSISTANT_MODES = ['staff', 'study', 'public'] as const;
export type AssistantMode = (typeof ASSISTANT_MODES)[number];

// ───────────── Sự kiện luồng (SSE) ─────────────
// Không bao giờ có tham số hay kết quả tool trong luồng: sự kiện `tool` chỉ có tên và nhãn tiếng Việt.
export type AssistantStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string; label: string }
  | { type: 'action'; action: AgentActionDto }
  | { type: 'plan'; action: AgentActionDto }
  // reply: câu trả lời đầy đủ ĐÃ LỌC liên kết (thay cho phần chữ đã chạy); runId: id lượt để đánh giá (null với khách).
  | { type: 'done'; reply: string; runId: string | null; stopped: boolean }
  | { type: 'error'; message: string; code?: 'replaced' | 'timeout' };

// Một sự kiện SSE: một dòng `data:` JSON + dòng trống. Dòng bắt đầu bằng ":" là chú thích (giữ kết nối sống).
export const formatSseEvent = (event: AssistantStreamEvent): string => `data: ${JSON.stringify(event)}\n\n`;
export const SSE_PING = ': ping\n\n';

// Bộ đọc SSE tăng dần (chữ có thể bị cắt ở bất kỳ đâu giữa hai lần đọc): trả các sự kiện đã đủ, giữ phần dở cho lần sau.
export function createSseParser(): (chunk: string) => AssistantStreamEvent[] {
  let buffer = '';
  return (chunk) => {
    buffer += chunk.replace(/\r\n?/g, '\n');
    const out: AssistantStreamEvent[] = [];
    let end = buffer.indexOf('\n\n');
    while (end >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) {
        try {
          out.push(JSON.parse(data) as AssistantStreamEvent);
        } catch {
          // bỏ khối hỏng
        }
      }
      end = buffer.indexOf('\n\n');
    }
    return out;
  };
}

// ───────────── Nhãn tool (tiếng Việt) ─────────────
// Mọi tool của agent phải có nhãn (unit test đỏ nếu thiếu). Nhãn hiện ở ngăn chat trong lúc tool chạy.
export const AGENT_TOOL_LABELS: Record<string, string> = {
  list_posts: 'Đang xem danh sách bài viết…',
  list_categories: 'Đang xem chuyên mục…',
  get_post_draft: 'Đang đọc bài nháp…',
  create_post_draft: 'Đang tạo bài nháp…',
  create_post_with_media: 'Đang tạo bài nháp…',
  update_post_draft: 'Đang sửa bài nháp…',
  submit_post_for_review: 'Đang gửi bài chờ duyệt…',
  create_announcement: 'Đang soạn thông báo…',
  approve_post: 'Đang chuẩn bị yêu cầu duyệt bài…',
  schedule_post: 'Đang chuẩn bị yêu cầu hẹn giờ đăng…',
  reschedule_post: 'Đang chuẩn bị yêu cầu dời lịch đăng…',
  unpublish_post: 'Đang chuẩn bị yêu cầu gỡ bài…',
  create_and_publish_post: 'Đang chuẩn bị bài để đăng…',
  create_routine: 'Đang chuẩn bị tác vụ định kỳ…',
  draft_social_post: 'Đang soạn bài mạng xã hội và tạo ảnh…',
  schedule_social_post: 'Đang chuẩn bị hẹn đăng mạng xã hội…',
  cancel_social_post: 'Đang chuẩn bị huỷ hẹn đăng…',
  list_social_posts: 'Đang xem bài mạng xã hội…',
  list_occasions: 'Đang xem lịch dịp lễ…',
  get_school_profile: 'Đang đọc hồ sơ trường…',
  propose_plan: 'Đang lập kế hoạch…',
  check_deadlines: 'Đang xem các hạn sắp tới…',
  list_assignees: 'Đang xem danh sách người nhận việc…',
  list_assignee_groups: 'Đang xem các nhóm người nhận…',
  update_task_status: 'Đang cập nhật trạng thái việc…',
  create_task: 'Đang giao việc…',
  task_progress: 'Đang xem tiến độ công việc…',
  find_audience: 'Đang tìm đối tượng nhận thông báo…',
  read_document: 'Đang đọc tài liệu gửi kèm…',
  attach_document: 'Đang đính kèm tài liệu…',
  get_system_status: 'Đang kiểm tra hệ thống…',
  summarize_day: 'Đang tổng hợp việc trong ngày…',
  get_timetable: 'Đang xem thời khoá biểu…',
  find_substitutes: 'Đang tìm người dạy thay…',
  explain_timetable_gaps: 'Đang xem kết quả xếp lịch…',
  search_library: 'Đang tìm trong Thư viện số…',
  search_my_library: 'Đang tìm trong Thư viện số…',
  search_school_news: 'Đang tìm tin tức của trường…',
  list_school_events: 'Đang xem lịch sự kiện…',
  get_admission_info: 'Đang xem thông tin tuyển sinh…',
  get_school_contact: 'Đang xem thông tin liên hệ…',
  get_current_page: 'Đang đọc trang bạn đang xem…',
  ops_recent_errors: 'Đang xem lỗi gần đây…',
  ops_queue_status: 'Đang xem hàng đợi…',
  ops_health: 'Đang kiểm tra sức khoẻ hệ thống…',
  ops_last_backup: 'Đang xem bản sao lưu gần nhất…',
  ops_config: 'Đang xem cấu hình…',
  // Bước 44: trợ lý tìm tài liệu (chỉ chạy nền).
  WebSearch: 'Đang tìm trên các nguồn được phép…',
  fetch_source_page: 'Đang đọc trang nguồn…',
  list_library_gaps: 'Đang xem môn, khối còn thiếu tài liệu…',
  check_duplicate: 'Đang kiểm tài liệu trùng…',
  propose_candidate: 'Đang gửi đề xuất cho thủ thư…',
  report_superseded: 'Đang báo văn bản hết hiệu lực…',
};
export const agentToolLabel = (name: string): string => AGENT_TOOL_LABELS[name] ?? 'Đang xử lý…';

// ───────────── Ngữ cảnh trang ─────────────
// Trình duyệt chỉ gửi { kind, id }; tiêu đề trang chỉ dùng ở giao diện, không bao giờ vào prompt (tránh chèn lệnh).
// Không có loại nào cho trang điểm, rèn luyện, tổng kết.
export const ASSISTANT_PAGE_KINDS = ['post', 'task', 'announcement', 'class', 'teaching', 'timetable', 'library_item'] as const;
export type AssistantPageKind = (typeof ASSISTANT_PAGE_KINDS)[number];
export const ASSISTANT_PAGE_KIND_NAMES: Record<AssistantPageKind, string> = {
  post: 'Bài viết',
  task: 'Công việc',
  announcement: 'Thông báo',
  class: 'Lớp',
  teaching: 'Phân công giảng dạy',
  timetable: 'Thời khoá biểu',
  library_item: 'Tài liệu thư viện',
};
// Học sinh chỉ có ngữ cảnh tài liệu thư viện.
export const STUDY_PAGE_KINDS: readonly AssistantPageKind[] = ['library_item'];
// Loại trang có id cụ thể (teaching, timetable là cả trang).
export const PAGE_KINDS_WITH_ID: readonly AssistantPageKind[] = ['post', 'task', 'announcement', 'class', 'library_item'];

export interface AssistantPageRef {
  kind: AssistantPageKind;
  id?: string;
}

// ───────────── Trạng thái, đánh giá ─────────────

export interface AgentStatusDto {
  enabled: boolean;
  remaining: number;
  limit: number;
}

export const AGENT_FEEDBACK_RATINGS = ['UP', 'DOWN'] as const;
export type AgentFeedbackRating = (typeof AGENT_FEEDBACK_RATINGS)[number];
export const AGENT_FEEDBACK_REASONS = ['WRONG', 'MISUNDERSTOOD', 'NO_SOURCE', 'SLOW', 'OTHER'] as const;
export type AgentFeedbackReason = (typeof AGENT_FEEDBACK_REASONS)[number];
export const AGENT_FEEDBACK_REASON_NAMES: Record<AgentFeedbackReason, string> = {
  WRONG: 'Sai thông tin',
  MISUNDERSTOOD: 'Không hiểu ý',
  NO_SOURCE: 'Thiếu nguồn',
  SLOW: 'Quá chậm',
  OTHER: 'Lý do khác',
};
export const AGENT_FEEDBACK_PER_HOUR = 60;

export interface AgentFeedbackInput {
  runId: string;
  rating: AgentFeedbackRating;
  reason?: AgentFeedbackReason;
}

// ───────────── Gợi ý câu hỏi, lệnh nhanh ─────────────

export interface AssistantSuggestion {
  label: string;
  // Hiện khi có ít nhất một quyền trong danh sách (bỏ trống = mọi người của chế độ đó).
  permissions?: readonly Permission[];
  // Chỉ hiện khi đang xem loại trang này; bỏ trống = khi không có ngữ cảnh trang.
  page?: AssistantPageKind;
}

export const ASSISTANT_SUGGESTIONS: Record<AssistantMode, readonly AssistantSuggestion[]> = {
  staff: [
    { label: 'Bài nào đang chờ duyệt?', permissions: ['post:approve'] },
    { label: 'Tuần này có việc nào quá hạn?', permissions: ['task:assign', 'task:read:all'] },
    { label: 'Hôm nay tôi có việc gì sắp đến hạn?', permissions: ['task:read:own'] },
    { label: 'Hôm nay tôi dạy tiết nào?', permissions: ['timetable:read'] },
    { label: 'Tình trạng hệ thống hôm nay thế nào?', permissions: ['system:read'] },
    { label: 'Tìm tài liệu ôn tập Toán lớp 10 trong thư viện', permissions: ['library:submit', 'library:manage'] },
    { label: 'Dịp nào sắp tới cần đăng bài?', permissions: ['social:publish'] },
    { label: 'Chuẩn bị bài cho dịp gần nhất', permissions: ['social:publish'] },
    { label: 'Tóm tắt bài này', page: 'post' },
    { label: 'Bài này còn thiếu gì trước khi đăng?', page: 'post', permissions: ['post:create'] },
    { label: 'Việc này còn ai chưa xong?', page: 'task' },
    { label: 'Tóm tắt thông báo này', page: 'announcement' },
    { label: 'Lớp này có bao nhiêu học sinh, ai chủ nhiệm?', page: 'class' },
    { label: 'Giáo viên nào đang thiếu tiết so với định mức?', page: 'teaching', permissions: ['teaching:read'] },
    { label: 'Hôm nay có ai nghỉ cần dạy thay không?', page: 'timetable', permissions: ['timetable:manage'] },
    { label: 'Tài liệu này dành cho ai, nói về gì?', page: 'library_item' },
  ],
  study: [
    { label: 'Giải thích giúp em một khái niệm trong bài học' },
    { label: 'Gợi ý cách ôn tập cho bài kiểm tra sắp tới' },
    { label: 'Giải thích phần chính của tài liệu này', page: 'library_item' },
    { label: 'Tài liệu này có những ý quan trọng nào?', page: 'library_item' },
  ],
  public: [{ label: 'Điểm chuẩn lớp 10 năm nay là bao nhiêu?' }, { label: 'Sắp tới trường có sự kiện gì?' }, { label: 'Số điện thoại văn phòng trường?' }],
};

// Gợi ý người này làm được (lọc theo quyền như menu) và hợp với trang đang xem.
export function assistantSuggestions(mode: AssistantMode, permissions: readonly string[], page: AssistantPageKind | null): string[] {
  return ASSISTANT_SUGGESTIONS[mode]
    // Đang xem một trang: gợi ý của loại trang đó; không có ngữ cảnh: gợi ý chung.
    .filter((s) => (s.page ?? null) === page)
    .filter((s) => !s.permissions || s.permissions.some((p) => permissions.includes(p)))
    .map((s) => s.label);
}

export interface AssistantCommand {
  command: string;
  description: string;
  // Câu mẫu thay vào ô nhập; người dùng sửa rồi mới gửi.
  template: string;
  modes: readonly AssistantMode[];
  permissions?: readonly Permission[];
}

export const ASSISTANT_COMMANDS: readonly AssistantCommand[] = [
  { command: '/tomtat', description: 'Tóm tắt trang đang xem', template: 'Tóm tắt giúp tôi nội dung trang tôi đang xem.', modes: ['staff', 'study'] },
  { command: '/baiviet', description: 'Soạn bài tin', template: 'Soạn giúp tôi bài tin về: ', modes: ['staff'], permissions: ['post:create'] },
  { command: '/thongbao', description: 'Gửi thông báo', template: 'Gửi thông báo cho [đối tượng] về: ', modes: ['staff'], permissions: ['announcement:send', 'announcement:manage'] },
  { command: '/giaoviec', description: 'Giao việc', template: 'Giao việc [nội dung] cho [người/tổ], hạn [ngày]', modes: ['staff'], permissions: ['task:assign'] },
  { command: '/lichday', description: 'Lịch dạy hôm nay', template: 'Hôm nay tôi dạy những tiết nào?', modes: ['staff'], permissions: ['timetable:read'] },
  { command: '/hethong', description: 'Tình trạng hệ thống', template: 'Tình trạng hệ thống hiện tại thế nào?', modes: ['staff'], permissions: ['system:read'] },
  { command: '/giaithich', description: 'Giải thích khái niệm', template: 'Giải thích giúp em khái niệm: ', modes: ['study'] },
  { command: '/onthi', description: 'Gợi ý ôn tập', template: 'Gợi ý giúp em cách ôn tập phần: ', modes: ['study'] },
];

export function assistantCommands(mode: AssistantMode, permissions: readonly string[]): AssistantCommand[] {
  return ASSISTANT_COMMANDS.filter((c) => c.modes.includes(mode) && (!c.permissions || c.permissions.some((p) => permissions.includes(p))));
}

// ───────────── Lịch sử trong trình duyệt ─────────────

export const CHAT_STORAGE_PREFIX = 'pvh-chat:';
export const CHAT_HISTORY_MAX_TURNS = 30;
export const CHAT_HISTORY_MAX_BYTES = 50_000;
export const CHAT_HISTORY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const chatStorageKey = (userId: string | null, mode: AssistantMode) => `${CHAT_STORAGE_PREFIX}${userId ?? 'guest'}:${mode}`;

export interface StoredChatTurn {
  role: 'user' | 'assistant';
  text: string;
  at: number; // ms
  runId?: string | null;
}

// Cắt lịch sử: bỏ lượt quá 24 giờ, giữ 30 lượt cuối, rồi bỏ dần lượt cũ tới khi JSON ≤ 50 KB (tính theo byte UTF-8).
export function trimChatHistory(turns: readonly StoredChatTurn[], now = Date.now()): StoredChatTurn[] {
  let kept = turns.filter((t) => now - t.at <= CHAT_HISTORY_MAX_AGE_MS).slice(-CHAT_HISTORY_MAX_TURNS);
  const size = (list: StoredChatTurn[]) => new TextEncoder().encode(JSON.stringify(list)).length;
  while (kept.length > 0 && size(kept) > CHAT_HISTORY_MAX_BYTES) kept = kept.slice(1);
  return kept;
}
