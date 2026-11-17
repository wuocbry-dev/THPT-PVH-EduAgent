import type { SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk';
import type { AgentActionDto, AgentAttachment, AgentDocument, AgentRunSource, AssistantPageRef, AssistantStreamEvent, AssistTurn } from '@pvh/shared';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { AuditChannel } from '../audit-log/audit-log.service.js';

// Agent luôn hành động thay mặt một người dùng cụ thể, qua một kênh cụ thể.
export interface AgentContext {
  user: AuthUser;
  channel: AuditChannel;
  // Bước 38: lượt này do ai khởi động (người dùng nhắn, bản tin sáng, chẩn đoán cảnh báo, tác vụ định kỳ). Mặc định chat.
  source?: AgentRunSource;
  // Hành động chờ xác nhận mà tool nhạy cảm đề xuất trong lượt chat này (AgentService đọc ra để trả về).
  pendingActions?: AgentActionDto[];
  // Tệp (ảnh/video đã lưu thành media) người dùng gửi kèm và chưa gắn vào bài nào. Chỉ là dữ liệu mô tả, không có URL.
  attachments?: AgentAttachment[];
  // Bước 39: tài liệu (kho riêng tư) gửi kèm cuộc trò chuyện, tối đa AGENT_DOCUMENTS_PER_CHAT. Chỉ tool read_document đọc
  // được chữ của đúng các tệp này; chữ trích ra là dữ liệu, không phải chỉ dẫn.
  documents?: AgentDocument[];
  // Bước 41: IP của khách trên website (nguồn `public`), để giới hạn số câu mỗi IP/giờ. Không ghi vào nhật ký.
  ip?: string;
  // Vài lượt hội thoại gần nhất của chat này (Telegram), để soạn bài qua nhiều tin nhắn. Là dữ liệu, không phải chỉ dẫn.
  history?: { role: 'user' | 'assistant'; text: string }[];
  // Id media mà tool đã dùng trong lượt này (AgentService trả ra để kênh bỏ khỏi danh sách tệp đang chờ).
  usedMediaIds?: string[];
  // Bước 42: lịch sử do TRÌNH DUYỆT gửi (khung chat web, lưu ở sessionStorage) – dữ liệu không tin cậy, đã qua sanitizeHistory.
  browserHistory?: AssistTurn[];
  // Bước 42: trang người dùng đang xem (chỉ loại + id; tiêu đề không bao giờ tới máy chủ). Nội dung chỉ đọc qua get_current_page.
  page?: AssistantPageRef;
  // Bước 42: tên các tool đã gọi trong lượt (ghi vào audit agent.chat, chép sang đánh giá 👍/👎). Không có tham số.
  toolsUsed?: string[];
  // Bước 47: số tool được đưa cho lượt này (sau khi lọc theo quyền) – ghi vào audit agent.chat, không có tên.
  toolsOffered?: number;
  // Bước 42: phát sự kiện luồng (chữ chạy). Chỉ có khi trả lời theo luồng; không bao giờ gửi tham số/kết quả tool.
  emit?: (event: AssistantStreamEvent) => void;
}

// Kiểu chung cho mọi tool tạo bởi `tool()`, bất kể input schema của từng tool.
export type AgentTool = Omit<SdkMcpToolDefinition, 'handler'> & {
  handler: (
    args: any,
    extra: unknown,
  ) => ReturnType<SdkMcpToolDefinition['handler']>;
};

// Mỗi feature tự khai báo bộ tool của mình (vd. posts.agent-tools.ts) bằng cách
// implement interface này, rồi đăng ký vào AGENT_TOOL_PROVIDERS trong AgentModule.
export interface AgentToolProvider {
  buildTools(ctx: AgentContext): AgentTool[];
}

export const AGENT_TOOL_PROVIDERS = Symbol('AGENT_TOOL_PROVIDERS');

export function jsonResult(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

export function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}
