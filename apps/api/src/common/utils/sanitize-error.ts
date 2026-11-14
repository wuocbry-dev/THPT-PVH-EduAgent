const MAX_MESSAGE = 300;

// Thông điệp lỗi chỉ giữ phần mô tả: bỏ mọi thứ có thể là bí mật hay dữ liệu người dùng
// (URL kể cả chuỗi kết nối CSDL có mật khẩu, query ký sẵn, JWT, token bot, email, chuỗi dài giống khoá).
export function sanitizeErrorMessage(message: string): string {
  const firstLine = message.split('\n')[0] ?? '';
  return scrubSecrets(firstLine).replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE) || 'Lỗi không có mô tả';
}

// Bỏ URL, token, email, query ký sẵn, chuỗi dài giống khoá (giữ xuống dòng). Dùng chung cho thông điệp lỗi một dòng
// và văn bản nhiều dòng (bước 38: chẩn đoán của Trợ lý AI trực hệ thống, `sanitizeMultiline`).
export function scrubSecrets(text: string): string {
  return text
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
    .replace(/\beyJ[\w-]+\.[\w-]+(\.[\w-]+)?/g, '<token>')
    .replace(/\b\d{6,}:[\w-]{20,}/g, '<token>')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '<email>')
    .replace(/[?&][\w-]*(token|signature|credential|key|secret|password)[\w-]*=[^\s&]*/gi, '<query>')
    .replace(/\b[A-Za-z0-9_+/=-]{32,}\b/g, '<…>');
}

// Văn bản nhiều dòng: làm sạch bí mật từng dòng, gộp khoảng trắng thừa, cắt `max` ký tự.
export function sanitizeMultiline(text: string, max: number): string {
  return scrubSecrets(text)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}
