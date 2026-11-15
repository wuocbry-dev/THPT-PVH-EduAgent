import { PUBLIC_QUESTION_MAX, STUDY_QUESTION_MAX, type AssistantMode } from "@pvh/shared";

// Bước 42 – ba "chế độ" của một khung chat dùng chung: Trợ lý AI nhân sự, Hỏi bài (học sinh), Hỏi nhà trường (khách).
export interface ModeConfig {
  streamPath: string;
  title: string;
  assistantName: string;
  greeting: string;
  maxChars: number;
  historyTurns: number;
  attachments: boolean;
  feedback: boolean;
  // Trang toàn màn hình của cùng khung (bong bóng ẩn ở đây).
  fullPageSlug: string | null;
  notice?: string;
}

export const MODES: Record<AssistantMode, ModeConfig> = {
  staff: {
    streamPath: "/agent/chat/stream",
    title: "Trợ lý AI",
    assistantName: "Trợ lý",
    greeting: "Xin chào! Tôi có thể tra cứu, soạn bài, giao việc, lập kế hoạch… trong phạm vi quyền của bạn.",
    maxChars: 4000,
    historyTurns: 6,
    attachments: true,
    feedback: true,
    fullPageSlug: "tro-ly-ai",
  },
  study: {
    streamPath: "/study/ask/stream",
    title: "Trợ lý học tập",
    assistantName: "Trợ lý học tập",
    greeting: "Em muốn hỏi gì về bài học? Mình trả lời từ tài liệu Thư viện số em được đọc và luôn ghi nguồn.",
    maxChars: STUDY_QUESTION_MAX,
    historyTurns: 6,
    attachments: false,
    feedback: true,
    fullPageSlug: "hoi-bai",
    notice: "Trợ lý gợi ý cách làm, không làm bài hộ, và tạm khoá khi em đang làm trắc nghiệm.",
  },
  public: {
    streamPath: "/public/ask/stream",
    title: "Hỏi nhà trường",
    assistantName: "Trợ lý của trường",
    greeting: "Bạn có thể hỏi về tuyển sinh, sự kiện, tin tức hay thông tin liên hệ của trường.",
    maxChars: PUBLIC_QUESTION_MAX,
    historyTurns: 4,
    attachments: false,
    feedback: false,
    fullPageSlug: null,
    notice: "Câu trả lời do AI soạn từ dữ liệu trên website, có thể chưa đầy đủ. Điểm, tài khoản, thông tin học sinh: vui lòng liên hệ trực tiếp nhà trường.",
  },
};
