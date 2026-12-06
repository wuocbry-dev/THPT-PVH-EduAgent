import { SOCIAL_CARD_FIELD_LIMITS, SOCIAL_CARD_TEMPLATE_INFO, SOCIAL_CARD_TEMPLATES, SOCIAL_TEXT_MAX, SOCIAL_ZALO_TITLE_MAX } from '@pvh/shared';

// Bước 54 – quy tắc giọng văn mạng xã hội của trường, viết MỘT lần. Dùng ở hai nơi:
//   1. mô tả tool draft_social_post (agent chat tự viết chữ rồi truyền vào tool, không gọi AI lồng trong tool);
//   2. nút "Viết giúp bằng AI" (SocialWriterService, nguồn social_draft, không tool).

export const SOCIAL_VOICE_RULES = [
  'Giọng văn thân thiện, đứng đắn, đúng mực của một trường THPT; tiếng Việt có dấu, đúng chính tả.',
  'Câu đầu tiên nói ngay điều chính (sự kiện gì, khi nào, ở đâu).',
  'Facebook: 3–6 câu, 1–3 emoji phù hợp (không lạm dụng), kết bằng liên kết về website của trường nếu có.',
  'Zalo: có tiêu đề ngắn (≤ 150 ký tự) và nội dung ngắn gọn.',
  'Không nêu họ tên kèm lớp của học sinh, trừ khi chính chữ đó đã có trong bài đã đăng trên website.',
  'Không bao giờ nêu điểm, kết quả học tập, số điện thoại cá nhân, địa chỉ nhà.',
  'Không hứa hẹn hay cam kết thay nhà trường (học bổng, chỉ tiêu, quyền lợi) nếu nguồn không ghi rõ.',
  'Chỉ gắn liên kết về website của trường; không liên kết trang khác.',
] as const;

const templateLines = SOCIAL_CARD_TEMPLATES.map((t) => `- ${t}: ${SOCIAL_CARD_TEMPLATE_INFO[t].name} – ${SOCIAL_CARD_TEMPLATE_INFO[t].description}`).join('\n');
const L = SOCIAL_CARD_FIELD_LIMITS;

export const SOCIAL_CARD_GUIDE = `Ảnh thẻ (code vẽ theo mẫu của trường, không vẽ ảnh bằng AI). Chọn MỘT mẫu hợp nội dung:
${templateLines}
Ô chữ ngắn hợp mẫu: headline (bắt buộc, ≤ ${L.headline} ký tự), badge (nhãn in hoa ≤ ${L.badge}, vd. "TIN TỨC"), subline (≤ ${L.subline}), bigNumber/bigLabel (mẫu admission, ≤ ${L.bigNumber}/${L.bigLabel}), source (mẫu learning, ≤ ${L.source}). Ngày (dateLabel) hệ thống tự lấy từ bài/sự kiện.`;

export const socialVoiceText = () => `Quy tắc giọng văn bài mạng xã hội của trường:\n${SOCIAL_VOICE_RULES.map((r) => `- ${r}`).join('\n')}\n\n${SOCIAL_CARD_GUIDE}`;

// Prompt của "Viết giúp bằng AI": phần riêng (sau coreRules) + yêu cầu trả JSON đúng khuôn.
export function socialWriterInstructions(channels: readonly ('FACEBOOK' | 'ZALO')[]): string {
  return `${socialVoiceText()}

Nhiệm vụ: viết bài đăng mạng xã hội cho nhà trường từ dữ liệu nguồn bên dưới (nếu có), cho các kênh: ${channels.join(', ')}.
Chỉ trả về MỘT đối tượng JSON, không giải thích, đúng khuôn:
{"facebookText": "≤ ${SOCIAL_TEXT_MAX} ký tự hoặc null", "zaloTitle": "≤ ${SOCIAL_ZALO_TITLE_MAX} ký tự hoặc null", "zaloText": "≤ ${SOCIAL_TEXT_MAX} ký tự hoặc null", "template": "${SOCIAL_CARD_TEMPLATES.join('|')}", "card": {"headline": "…", "badge": "…", "subline": "…"}}
Không viết liên kết: hệ thống tự thêm "Xem chi tiết" về website. Không thêm hashtag cố định của trường (hệ thống tự thêm).`;
}
