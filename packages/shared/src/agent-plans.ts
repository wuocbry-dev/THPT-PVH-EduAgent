// Bước 39 – Trợ lý AI làm nhiều bước: kế hoạch xác nhận một lần, tài liệu gửi kèm, đôn đốc việc.

// Loại bước của một kế hoạch: mỗi loại là một thao tác nghiệp vụ đã có, chạy qua đúng service của nó.
export const PLAN_STEP_KINDS = [
  'create_event',
  'send_announcement',
  'create_task',
  'create_post_draft',
  'submit_post',
  'schedule_post',
  'remind_task',
  // Bước 40: giáo viên nghỉ và dạy thay theo ngày.
  'record_absence',
  'create_substitution',
  // Bước 54: chia sẻ bài web lên Facebook/Zalo (sau bước hẹn đăng bài web trong cùng kế hoạch).
  'share_to_social',
] as const;
export type PlanStepKind = (typeof PLAN_STEP_KINDS)[number];

export const PLAN_STEP_KIND_NAMES: Record<PlanStepKind, string> = {
  create_event: 'Tạo sự kiện',
  send_announcement: 'Gửi thông báo',
  create_task: 'Giao việc',
  create_post_draft: 'Tạo bài nháp',
  submit_post: 'Gửi duyệt bài',
  schedule_post: 'Duyệt và hẹn đăng bài',
  remind_task: 'Nhắc người chưa xong việc',
  record_absence: 'Ghi giáo viên nghỉ',
  create_substitution: 'Sắp người dạy thay',
  share_to_social: 'Chia sẻ lên mạng xã hội',
};

export const PLAN_STEP_STATUSES = ['PENDING', 'SKIPPED', 'DONE', 'FAILED', 'NOT_RUN'] as const;
export type PlanStepStatus = (typeof PLAN_STEP_STATUSES)[number];

// Số bước tối đa mặc định (khoá `agent.plan_max_steps`).
export const PLAN_MAX_STEPS_DEFAULT = 8;
export const PLAN_MAX_STEPS_LIMIT = 20;
// Lời nhắc do Trợ lý AI viết (một đoạn cho cả lần nhắc; hệ thống tự thêm "Chào <họ tên>," trước khi gửi từng người).
export const TASK_REMIND_MESSAGE_MAX = 300;

export interface AgentPlanStepDto {
  position: number;
  kind: PlanStepKind;
  // Câu tiếng Việt đủ để người dùng nhận ra bước lạ: đối tượng, số người nhận, giờ gửi, tiêu đề.
  description: string;
  selected: boolean;
  status: PlanStepStatus;
  // Sau khi chạy: kết quả hoặc lý do lỗi/bỏ qua, và liên kết tới thứ đã tạo (trang quản lý trên web).
  resultMessage: string | null;
  link: string | null;
}

// POST /agent/actions/:id/confirm (kế hoạch): các bước được chọn lúc bấm Thực hiện. Bỏ trống = theo lựa chọn đã lưu.
export interface ConfirmPlanRequest {
  selected?: number[];
}

// ───────────── Tài liệu gửi cho Trợ lý AI ─────────────

// Tệp PDF/DOCX/XLSX/PPTX gửi cho trợ lý (Telegram hoặc web) nằm ở KHO RIÊNG TƯ, tự xoá sau 7 ngày nếu không dùng.
// Chỉ đọc được chữ của PDF và DOCX; tệp gốc chỉ thành tệp đính kèm công khai khi người dùng nói rõ.
export const AGENT_DOCUMENTS_PER_CHAT = 3;
export const AGENT_SOURCE_RETENTION_DAYS = 7;
export const DOCUMENT_TEXT_MAX_CHARS = 20_000;
export const DOCUMENT_MAX_PAGES = 30;
export const DOCUMENT_READ_TIMEOUT_MS = 15_000;

export interface AgentDocument {
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  // Chú thích người gửi kèm (Telegram), đã cắt ngắn. Là dữ liệu, không phải chỉ dẫn.
  caption?: string;
}

// ───────────── Đôn đốc việc ─────────────

// Bản tin tuần cho người giao việc: sáng thứ Hai, chỉ khi có việc giao nhiều người còn mở.
export const TASK_DIGEST_TIME = '07:00';
export const TASK_DIGEST_WEEKDAY = 1;

export interface TaskDigestPreferenceDto {
  // false: tài khoản không có quyền giao việc nên không có bản tin này.
  available: boolean;
  enabled: boolean;
  isDefault: boolean;
  channel: 'auto' | 'telegram' | 'web';
  telegramLinked: boolean;
  lastSentOn: string | null;
}
