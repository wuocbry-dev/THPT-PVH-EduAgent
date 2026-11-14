import type { MailMessage } from '../../infrastructure/mail/mail.service.js';

// Thư trả lời liên hệ (bước 37). Họ tên, tiêu đề, nội dung là dữ liệu người dùng nhập: escape trong HTML.

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function contactReplyEmail(input: { to: string; fullName: string; schoolName: string; subject: string; body: string }): MailMessage {
  const { to, fullName, schoolName, subject, body } = input;
  const text = [
    `Kính gửi ${fullName},`,
    '',
    `${schoolName} trả lời liên hệ "${subject}" của quý vị:`,
    '',
    body,
    '',
    `Trân trọng,`,
    schoolName,
  ].join('\n');
  const html = [
    `<p>Kính gửi ${escapeHtml(fullName)},</p>`,
    `<p>${escapeHtml(schoolName)} trả lời liên hệ “${escapeHtml(subject)}” của quý vị:</p>`,
    `<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>`,
    `<p>Trân trọng,<br>${escapeHtml(schoolName)}</p>`,
  ].join('\n');
  return { to, subject: `${schoolName} – Trả lời: ${subject}`.slice(0, 250), text, html };
}
