import {
  SOCIAL_CARD_FIELD_LIMITS,
  SOCIAL_CARD_TEMPLATE_INFO,
  SOCIAL_CARD_TEMPLATES,
  SOCIAL_CARD_VARIANTS_MAX,
  SOCIAL_MOTIF_INFO,
  SOCIAL_MOTIFS,
  SOCIAL_TEXT_MAX,
  SOCIAL_ZALO_TITLE_MAX,
  type SocialAiMode,
} from '@pvh/shared';

// Bước 54 – quy tắc giọng văn mạng xã hội của trường, viết MỘT lần. Dùng ở ba nơi:
//   1. mô tả tool draft_social_post (agent chat tự viết chữ rồi truyền vào tool, không gọi AI lồng trong tool);
//   2. nút "Viết giúp bằng AI" (SocialWriterService, nguồn social_draft, không tool);
//   3. (bước 55) nháp soạn sẵn trước dịp (nguồn social_occasion, chạy nền, không tool).

export const SOCIAL_VOICE_RULES = [
  'Giọng văn thân thiện, đứng đắn, đúng mực của một trường THPT; tiếng Việt có dấu, đúng chính tả.',
  'Câu đầu tiên nói ngay điều chính (sự kiện gì, khi nào, ở đâu).',
  'Facebook: 3–6 câu, 1–3 emoji phù hợp (không lạm dụng), kết bằng liên kết về website của trường nếu có.',
  'Zalo: có tiêu đề ngắn (≤ 150 ký tự) và nội dung ngắn gọn.',
  'Không nêu họ tên kèm lớp của học sinh, trừ khi chính chữ đó đã có trong bài đã đăng trên website.',
  'Không bao giờ nêu điểm, kết quả học tập, số điện thoại cá nhân, địa chỉ nhà.',
  'Không hứa hẹn hay cam kết thay nhà trường (học bổng, chỉ tiêu, quyền lợi) nếu nguồn không ghi rõ.',
  'Chỉ gắn liên kết về website của trường; không liên kết trang khác.',
  // Bước 55
  'Ngày của dịp lễ (dương lịch, âm lịch) chỉ lấy đúng từ dữ liệu được đưa hoặc từ tool list_occasions; không tự đoán, không tự tính âm lịch. Dịp chưa có trong lịch (kỳ thi, lịch của Sở…) thì nói rõ chưa có ngày và hướng dẫn người dùng thêm dịp riêng ở trang Lịch nội dung.',
  'Chỉ dùng điều có trong hồ sơ trường hoặc nguồn; không bịa thành tích, con số, năm thành lập.',
] as const;

// Giọng theo dịp (tone do code đặt cho từng dịp).
export const SOCIAL_TONE_RULES = {
  celebrate: 'Dịp vui: lời chúc ấm áp, có thể "chúc mừng", 1–3 emoji hợp dịp.',
  solemn:
    'Dịp trang trọng (tưởng niệm, giỗ Tổ, ngày sinh Bác…): giọng trang nghiêm, tri ân; KHÔNG emoji, KHÔNG dùng chữ "chúc mừng", không câu đùa; ảnh chỉ dùng hoạ tiết trang nhã, không dùng mẫu "celebrate".',
} as const;

const templateLines = SOCIAL_CARD_TEMPLATES.map((t) => `- ${t}: ${SOCIAL_CARD_TEMPLATE_INFO[t].name} – ${SOCIAL_CARD_TEMPLATE_INFO[t].description}`).join('\n');
const motifLines = SOCIAL_MOTIFS.map((m) => `- ${m}: ${SOCIAL_MOTIF_INFO[m].name}${SOCIAL_MOTIF_INFO[m].solemn ? ' (dùng được cho dịp trang trọng)' : ''}`).join('\n');
const L = SOCIAL_CARD_FIELD_LIMITS;

export const SOCIAL_CARD_GUIDE = `Ảnh thẻ (code vẽ theo mẫu của trường, không vẽ ảnh bằng AI). Chọn mẫu hợp nội dung:
${templateLines}
Ô chữ ngắn hợp mẫu: headline (bắt buộc, ≤ ${L.headline} ký tự), badge (nhãn in hoa ≤ ${L.badge}, vd. "TIN TỨC"), subline (≤ ${L.subline}), bigNumber/bigLabel (mẫu admission, ≤ ${L.bigNumber}/${L.bigLabel}), source (mẫu learning, ≤ ${L.source}), occasion (mẫu occasion: tên dịp ≤ ${L.occasion}). Ngày (dateLabel) và ngày âm lịch hệ thống tự điền từ bài/sự kiện/dịp.
Hoạ tiết theo dịp (motif; mẫu occasion vẽ lớn, mẫu notice vẽ nhỏ ở góc):
${motifLines}`;

export const socialVoiceText = () =>
  `Quy tắc giọng văn bài mạng xã hội của trường:\n${SOCIAL_VOICE_RULES.map((r) => `- ${r}`).join('\n')}\n- ${SOCIAL_TONE_RULES.celebrate}\n- ${SOCIAL_TONE_RULES.solemn}\n\n${SOCIAL_CARD_GUIDE}`;

const EDIT_INSTRUCTIONS: Record<Exclude<SocialAiMode, 'variants'>, string> = {
  shorter: 'Viết lại NGẮN HƠN (bớt khoảng một nửa), giữ đủ thông tin chính (sự kiện, ngày giờ, địa điểm).',
  formal: 'Viết lại TRANG TRỌNG HƠN: câu chỉnh chu, bớt từ suồng sã, ít emoji hơn.',
  friendly: 'Viết lại THÂN THIỆN HƠN: gần gũi, ấm áp với học sinh và phụ huynh, vẫn đúng mực.',
  emoji_more: 'Thêm 2–4 emoji hợp nội dung vào chỗ thích hợp; không đổi ý.',
  emoji_none: 'Bỏ hết emoji; giữ nguyên ý và câu chữ.',
};

// Prompt của "Viết giúp bằng AI" và nháp soạn sẵn: phần riêng (sau coreRules) + yêu cầu trả JSON đúng khuôn.
export function socialWriterInstructions(channels: readonly ('FACEBOOK' | 'ZALO')[], mode: SocialAiMode = 'variants', textMax: number = SOCIAL_TEXT_MAX): string {
  const base = `${socialVoiceText()}

Không viết liên kết: hệ thống tự thêm "Xem chi tiết" về website. Không thêm hashtag cố định của trường (hệ thống tự thêm).`;
  if (mode !== 'variants') {
    return `${base}

Nhiệm vụ: sửa nhanh chữ hiện tại (khối CHU_HIEN_TAI) cho các kênh ${channels.join(', ')}. ${EDIT_INSTRUCTIONS[mode]} Không thêm thông tin mới ngoài nguồn và hồ sơ trường.
Chỉ trả về MỘT đối tượng JSON, không giải thích: {"facebookText": "≤ ${textMax} ký tự hoặc null", "zaloTitle": "≤ ${SOCIAL_ZALO_TITLE_MAX} ký tự hoặc null", "zaloText": "≤ ${textMax} ký tự hoặc null"}`;
  }
  return `${base}

Nhiệm vụ: viết bài đăng mạng xã hội cho nhà trường từ dữ liệu bên dưới, cho các kênh: ${channels.join(', ')}. Viết ĐÚNG 3 phương án chữ: short (Facebook 1–2 câu), medium (3–4 câu), long (5–6 câu); mỗi phương án ≤ ${textMax} ký tự. Đề xuất tối đa ${SOCIAL_CARD_VARIANTS_MAX} phương án ảnh thẻ KHÁC NHAU (mẫu/hoạ tiết/chữ/ảnh thật) hợp với nội dung; có dịp thì ưu tiên mẫu occasion với hoạ tiết của dịp; ảnh thật chỉ chọn id trong danh sách ảnh (ưu tiên ảnh hợp khung dọc 4:5 và ảnh đại diện).
Chỉ trả về MỘT đối tượng JSON, không giải thích, đúng khuôn:
{"variants": [{"length": "short", "facebookText": "… hoặc null", "zaloTitle": "… hoặc null", "zaloText": "… hoặc null"}, {"length": "medium", …}, {"length": "long", …}], "cards": [{"template": "${SOCIAL_CARD_TEMPLATES.join('|')}", "motif": "khoá hoạ tiết hoặc null", "fields": {"headline": "…", "occasion": "…", "badge": "…", "subline": "…"}, "photoMediaId": "id ảnh hoặc null"}]}`;
}
