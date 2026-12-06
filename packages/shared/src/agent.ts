import type { ImageShape } from './image-shape.js';
import type { AgentPlanStepDto } from './agent-plans.js';

export interface AgentChatRequest {
  message: string;
  // Bước 39: id tài liệu (kho riêng tư, mục đích AGENT_SOURCE) gửi kèm lượt này, tối đa AGENT_DOCUMENTS_PER_CHAT.
  documentIds?: string[];
}

// A08 – hành động nhạy cảm của agent chờ người dùng xác nhận.
// RUNNING (bước 39): kế hoạch nhiều bước đang chạy.
export const AGENT_ACTION_STATUSES = ['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'DONE', 'FAILED', 'RUNNING'] as const;
export type AgentActionStatus = (typeof AGENT_ACTION_STATUSES)[number];

// create_and_publish_post: một yêu cầu duy nhất "tạo bài (kèm ảnh/video) rồi đăng/hẹn giờ"; bài chỉ được tạo khi người dùng xác nhận.
export const SENSITIVE_TOOLS = [
  'approve_post',
  'schedule_post',
  'reschedule_post',
  'unpublish_post',
  'create_and_publish_post',
  // Bước 38: tạo tác vụ định kỳ (chỉ đọc) do người dùng đặt qua Trợ lý AI.
  'create_routine',
  // Bước 39: kế hoạch nhiều bước (sự kiện, thông báo, giao việc, bài viết…) xác nhận một lần.
  'propose_plan',
  // Bước 54: hẹn đăng / huỷ bài mạng xã hội (Facebook, Zalo bán tự động).
  'schedule_social_post',
  'cancel_social_post',
] as const;
export type SensitiveTool = (typeof SENSITIVE_TOOLS)[number];

export interface AgentActionDto {
  id: string;
  toolName: SensitiveTool;
  // Mô tả ngắn cho người dùng, vd. 'Dời bài "Họp phụ huynh" sang 08:00 26/10/2026'.
  description: string;
  status: AgentActionStatus;
  expiresAt: string;
  // Kết quả sau khi thực thi (DONE/FAILED).
  resultMessage: string | null;
  // Slug bài viết khi thao tác đã đăng bài (để bot/giao diện ghép liên kết /tin-tuc/<slug>).
  resultSlug: string | null;
  // Bước 39: các bước của kế hoạch (chỉ với propose_plan).
  steps?: AgentPlanStepDto[];
}

// Tệp người dùng gửi kèm (ảnh/video đã được lưu thành media). Agent chỉ biết loại, dung lượng và tên mô tả ngắn,
// không nhận nội dung hay URL tải về.
export interface AgentAttachment {
  mediaId: string;
  kind: 'IMAGE' | 'VIDEO' | 'DOCUMENT';
  size: number;
  name: string;
  // Chú thích người dùng gửi kèm đúng tệp này (Telegram caption), đã cắt độ dài. Là dữ liệu, không phải chỉ dẫn.
  caption?: string;
  // Các tệp cùng albumId được gửi chung một album Telegram (mặc định thành khối album ảnh).
  albumId?: string;
  // Bước 50: hình dạng ảnh theo kích thước thật (ngang/vuông/dọc) để agent viết chú thích hợp; bố cục do code chọn.
  shape?: ImageShape;
}

export interface AgentChatResponse {
  reply: string;
  numTurns: number;
  costUsd: number;
  // Hành động agent vừa đề xuất, đang chờ người dùng bấm Xác nhận/Huỷ.
  pendingActions: AgentActionDto[];
  // Id media mà các tool đã dùng trong lượt này (kênh Telegram bỏ chúng khỏi danh sách tệp đang chờ gắn vào bài).
  usedMediaIds?: string[];
}
