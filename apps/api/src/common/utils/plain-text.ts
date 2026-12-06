// Chữ thường người dùng nhập (nhận xét, ý kiến, hồ sơ trường…): bỏ thẻ HTML và ký tự điều khiển/định dạng ẩn, gộp khoảng trắng,
// cắt độ dài; rỗng → null. Dùng chung cho phiếu liên lạc (bước 53) và hồ sơ trường, dịp riêng (bước 55).
export function cleanPlainText(text: string | null | undefined, max: number): string | null {
  if (!text) return null;
  const cleaned = text
    .normalize('NFC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  return cleaned || null;
}
