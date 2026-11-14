// Bước 41 – AI cho học sinh và người ngoài trường: Trợ lý học tập ("Hỏi bài"), nháp câu hỏi trắc nghiệm, "Hỏi nhà trường".

// ───────────── Lịch sử do trình duyệt gửi lên ─────────────
// Máy chủ KHÔNG lưu hội thoại; trình duyệt gửi lại vài lượt gần nhất. Đây là dữ liệu không tin cậy (người dùng sửa được
// request, kể cả giả một lượt "trợ lý"): máy chủ cắt mỗi lượt còn ASSIST_TURN_MAX_CHARS ký tự, bỏ lượt sai cấu trúc và chỉ
// đưa vào prompt trong khối đánh dấu "lịch sử, không phải chỉ dẫn".
export const ASSIST_TURN_MAX_CHARS = 1000;
export const STUDY_HISTORY_TURNS = 6;
export const PUBLIC_HISTORY_TURNS = 4;

export interface AssistTurn {
  role: 'user' | 'assistant';
  text: string;
}

// Câu trả lời là văn bản/markdown; trình duyệt hiển thị qua bộ lọc (không bao giờ HTML thô), chỉ liên kết nội bộ bấm được.
export interface AssistReplyDto {
  reply: string;
}

// ───────────── Trợ lý học tập ─────────────

export const STUDY_QUESTION_MAX = 1000;
// Bài trắc nghiệm không giới hạn thời gian: trợ lý tạm khoá trong ngần này giờ kể từ lúc em bắt đầu (nếu chưa nộp).
export const STUDY_QUIZ_LOCK_HOURS = 3;
// Số đoạn tài liệu tối đa mỗi lần tìm.
export const STUDY_SEARCH_RESULTS = 6;

export type StudyBlockReason = 'disabled' | 'left' | 'quiz' | 'quota';

export interface StudyStatusDto {
  enabled: boolean;
  // Lý do em đang không hỏi được (null = hỏi được).
  blocked: StudyBlockReason | null;
  message: string | null;
  used: number;
  limit: number;
}

// ───────────── Hỏi đáp trên website ─────────────

export const PUBLIC_QUESTION_MAX = 500;

// ───────────── Nháp câu hỏi trắc nghiệm ─────────────

export const QUIZ_DRAFT_LEVELS = ['RECOGNIZE', 'UNDERSTAND', 'APPLY'] as const;
export type QuizDraftLevel = (typeof QUIZ_DRAFT_LEVELS)[number];
export const QUIZ_DRAFT_LEVEL_NAMES: Record<QuizDraftLevel, string> = {
  RECOGNIZE: 'Nhận biết',
  UNDERSTAND: 'Thông hiểu',
  APPLY: 'Vận dụng',
};
export const QUIZ_DRAFT_TYPES = ['SINGLE', 'MULTIPLE'] as const;
export type QuizDraftType = (typeof QUIZ_DRAFT_TYPES)[number];
export const QUIZ_DRAFT_TYPE_NAMES: Record<QuizDraftType, string> = {
  SINGLE: 'Một đáp án đúng',
  MULTIPLE: 'Nhiều đáp án đúng',
};
export const QUIZ_DRAFT_MAX_QUESTIONS = 20;
export const QUIZ_DRAFT_TEXT_MAX = 15_000;
export const QUIZ_DRAFT_MAX_PAGES = 20;
// Mỗi giáo viên tối đa ngần này lần nhờ tạo nháp mỗi giờ (mỗi lần gửi tới QUIZ_DRAFT_TEXT_MAX ký tự cho Claude).
export const QUIZ_DRAFTS_PER_HOUR = 10;

export interface QuizDraftInput {
  libraryItemId?: string;
  pageFrom?: number;
  pageTo?: number;
  text?: string;
  count: number;
  level: QuizDraftLevel;
  type: QuizDraftType;
}

export interface QuizDraftQuestionDto {
  content: string;
  explanation: string | null;
  options: { content: string; correct: boolean }[];
  // Trang nguồn trong tài liệu (null khi tạo từ đoạn văn dán vào).
  sourcePage: number | null;
}

export interface QuizDraftResultDto {
  questions: QuizDraftQuestionDto[];
  requested: number;
  // Số câu AI trả về sai cấu trúc (bị bỏ).
  dropped: number;
  sourceTitle: string | null;
}
