import type { MailMessage } from '../../infrastructure/mail/mail.service.js';
import { defang } from '../../common/utils/defang.js';

// Nội dung thư/tin đặt lại mật khẩu (bước 32). Tên người dùng và tên trường là dữ liệu người dùng nhập: escape trong HTML,
// defang trong tin Telegram (văn bản thuần). Link do hệ thống tạo nên giữ nguyên để bấm được.

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function resetEmail(input: { to: string; fullName: string; schoolName: string; url: string; minutes: number }): MailMessage {
  const { to, fullName, schoolName, url, minutes } = input;
  const subject = `${schoolName} – Đặt lại mật khẩu`;
  const text = [
    `Chào ${fullName},`,
    '',
    `Có yêu cầu đặt lại mật khẩu cho tài khoản của bạn trên hệ thống ${schoolName}.`,
    `Mở liên kết sau để đặt mật khẩu mới (hết hạn sau ${minutes} phút, chỉ dùng được một lần):`,
    url,
    '',
    'Nếu không phải bạn yêu cầu thì bỏ qua thư này, mật khẩu hiện tại vẫn giữ nguyên.',
  ].join('\n');
  const html = [
    `<p>Chào ${escapeHtml(fullName)},</p>`,
    `<p>Có yêu cầu đặt lại mật khẩu cho tài khoản của bạn trên hệ thống ${escapeHtml(schoolName)}.</p>`,
    `<p><a href="${escapeHtml(url)}">Đặt mật khẩu mới</a> (hết hạn sau ${minutes} phút, chỉ dùng được một lần).</p>`,
    `<p>Nếu nút không bấm được, chép liên kết này vào trình duyệt:<br>${escapeHtml(url)}</p>`,
    '<p>Nếu không phải bạn yêu cầu thì bỏ qua thư này, mật khẩu hiện tại vẫn giữ nguyên.</p>',
  ].join('\n');
  return { to, subject, text, html };
}

export function resetTelegramText(input: { schoolName: string; url: string; minutes: number }): string {
  return [
    `${defang(input.schoolName)}: có yêu cầu đặt lại mật khẩu tài khoản của bạn.`,
    `Mở liên kết sau để đặt mật khẩu mới (hết hạn sau ${input.minutes} phút, dùng một lần):`,
    input.url,
    'Nếu không phải bạn yêu cầu thì bỏ qua tin này.',
  ].join('\n');
}

// Bước 43 (bổ sung): báo mật khẩu vừa được đổi (không có link hay mã), gửi tới mọi địa chỉ bảo mật của tài khoản.
export function passwordChangedEmail(input: { to: string; fullName: string; schoolName: string; at: string; how: 'change' | 'reset' }): MailMessage {
  const { to, fullName, schoolName, at, how } = input;
  const subject = `${schoolName} – Mật khẩu tài khoản vừa được đổi`;
  const what = how === 'reset' ? 'được đặt lại bằng link quên mật khẩu' : 'được đổi trong trang Tài khoản';
  const lines = [
    `Mật khẩu tài khoản của bạn trên hệ thống ${schoolName} vừa ${what} lúc ${at} (giờ Việt Nam). Mọi phiên đăng nhập cũ đã bị đăng xuất.`,
    'Nếu đúng là bạn thì không cần làm gì thêm.',
    'Nếu KHÔNG phải bạn: vào trang đăng nhập, chọn "Quên mật khẩu" để đặt lại ngay, rồi báo quản trị hệ thống của trường.',
  ];
  const text = [`Chào ${fullName},`, '', ...lines].join('\n');
  const html = [`<p>Chào ${escapeHtml(fullName)},</p>`, ...lines.map((l) => `<p>${escapeHtml(l)}</p>`)].join('\n');
  return { to, subject, text, html };
}
