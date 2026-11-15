import { emailSubject } from '@pvh/shared';
import { defang } from '../../common/utils/defang.js';

// Bước 43 – MỘT mẫu email thông báo cố định (tiếng Việt): bản HTML đơn giản (bảng, CSS inline, màu navy, không ảnh ngoài,
// không script) và bản chữ thường. Nội dung chỉ có tiêu đề + trích ≤ 200 ký tự (đã cắt sẵn) + nút "Xem trên cổng". Mọi giá
// trị người dùng nhập đều escape HTML và qua defang(). Không bao giờ có URL ký sẵn, tệp đính kèm, mã kích hoạt, giá trị điểm.

export interface EmailItemContent {
  title: string;
  excerpt: string;
  // Dòng phụ (vd. "Bắt đầu 08:00 16/11/2026 · Hội trường · Toàn trường"), đã định dạng giờ Việt Nam.
  meta?: string | null;
}

export interface NotificationEmail {
  recipientName: string;
  categoryName: string;
  reason: string;
  important: boolean;
  items: EmailItemContent[];
  // Tiêu đề thư (một mục: tiêu đề của mục; nhiều mục: câu tóm tắt).
  subjectTitle: string;
  linkUrl: string | null;
  settingsUrl: string;
  // null = loại tin bắt buộc theo vai trò (không có link huỷ nhận).
  unsubscribeUrl: string | null;
}

const NAVY = '#0b2e4f';
const MUTED = '#5b6b7c';

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Chữ người dùng nhập: defang (không tự thành link/mention trong ứng dụng thư) rồi escape.
const safe = (s: string) => escapeHtml(defang(s));

export function renderNotificationEmail(c: NotificationEmail): { subject: string; text: string; html: string } {
  const subject = emailSubject(defang(c.subjectTitle), c.important);
  const greeting = `Chào ${c.recipientName},`;
  const name = c.categoryName.toLowerCase();
  const lead = c.important ? `Nhà trường gửi bạn ${name.includes('quan trọng') ? name : `${name} (quan trọng)`}:` : `Bạn có ${name} mới:`;

  const textItems = c.items.map((i) => [`• ${defang(i.title)}`, i.meta ? `  ${defang(i.meta)}` : '', i.excerpt ? `  ${defang(i.excerpt)}` : ''].filter(Boolean).join('\n'));
  const text = [
    greeting,
    '',
    lead,
    '',
    ...textItems,
    '',
    c.linkUrl ? `Xem trên cổng (cần đăng nhập): ${c.linkUrl}` : 'Đăng nhập cổng của trường để xem chi tiết.',
    '',
    '—',
    `Bạn nhận thư này vì ${c.reason}.`,
    `Cài đặt thông báo: ${c.settingsUrl}`,
    c.unsubscribeUrl ? `Không nhận loại tin này nữa: ${c.unsubscribeUrl}` : 'Đây là thư bắt buộc theo vai trò của bạn.',
    'Trường THPT Phan Văn Hớn – thư tự động, vui lòng không trả lời.',
  ].join('\n');

  const htmlItems = c.items
    .map(
      (i) => `<tr><td style="padding:12px 0;border-top:1px solid #e3e9ef">
<div style="font-size:16px;font-weight:600;color:${NAVY}">${safe(i.title)}</div>
${i.meta ? `<div style="font-size:13px;color:${MUTED};margin-top:2px">${safe(i.meta)}</div>` : ''}
${i.excerpt ? `<div style="font-size:14px;color:#1f2933;margin-top:6px;line-height:1.5">${safe(i.excerpt)}</div>` : ''}
</td></tr>`,
    )
    .join('');
  const button = c.linkUrl
    ? `<tr><td style="padding:16px 0"><a href="${escapeHtml(c.linkUrl)}" style="display:inline-block;background:${NAVY};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600;font-size:14px">Xem trên cổng</a></td></tr>`
    : '';
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f2f6f9;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f6f9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:14px;border:1px solid #dbe4ec">
<tr><td style="background:${NAVY};color:#ffffff;padding:16px 24px;border-radius:14px 14px 0 0;font-size:15px;font-weight:600">Trường THPT Phan Văn Hớn${c.important ? ' · <span style="color:#ffd27a">Quan trọng</span>' : ''}</td></tr>
<tr><td style="padding:20px 24px 4px 24px;font-size:14px;color:#1f2933">${safe(greeting)}<br>${escapeHtml(lead)}</td></tr>
<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${htmlItems}${button}</table></td></tr>
<tr><td style="padding:12px 24px 20px 24px;font-size:12px;color:${MUTED};border-top:1px solid #e3e9ef;line-height:1.6">
Bạn nhận thư này vì ${escapeHtml(c.reason)}.<br>
<a href="${escapeHtml(c.settingsUrl)}" style="color:${NAVY}">Cài đặt thông báo</a>${
    c.unsubscribeUrl ? ` · <a href="${escapeHtml(c.unsubscribeUrl)}" style="color:${NAVY}">Không nhận loại tin này nữa</a>` : ' · Thư bắt buộc theo vai trò của bạn.'
  }<br>Thư tự động, vui lòng không trả lời.
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// Bổ sung bước 43: báo email cá nhân vừa được bật/tắt dùng để đăng nhập (không link, không mã).
export function renderLoginEmailNotice(recipientName: string, masked: string, enabled: boolean, byAdmin: boolean): { subject: string; text: string; html: string } {
  const subject = `[THPT Phan Văn Hớn] ${enabled ? 'Email cá nhân đã dùng được để đăng nhập' : 'Email cá nhân thôi dùng để đăng nhập'}`;
  const who = byAdmin ? 'Quản trị hệ thống vừa' : 'Bạn vừa';
  const lines = [
    enabled
      ? `${who} bật đăng nhập bằng email ${masked} cho tài khoản của bạn. Tài khoản được cấp trước đây vẫn đăng nhập được như cũ.`
      : `${who} tắt đăng nhập bằng email ${masked}. Bạn vẫn đăng nhập bằng tài khoản được cấp; email này vẫn nhận thông báo.`,
    'Nếu không phải bạn hay quản trị của trường làm việc này, hãy đổi mật khẩu ngay và báo nhà trường.',
  ];
  return plainNotice(subject, recipientName, lines);
}

// Bổ sung bước 43: email nhận thông báo vừa đổi/xoá → thư báo (không link) tới địa chỉ CŨ đã xác minh, để chủ hộp thư biết
// nếu người khác gắn email của họ vào tài khoản. Địa chỉ mới chỉ hiện dạng đã che bớt.
export function renderAddressChangedNotice(recipientName: string, maskedNew: string | null, student: boolean): { subject: string; text: string; html: string } {
  const you = student ? 'em' : 'bạn';
  const subject = `[THPT Phan Văn Hớn] ${maskedNew ? 'Email nhận thông báo vừa được đổi' : 'Email nhận thông báo vừa bị xoá'}`;
  const lines = [
    maskedNew
      ? `Tài khoản của ${you} vừa đổi email nhận thông báo sang ${maskedNew}. Từ giờ địa chỉ này không nhận thư của trường nữa.`
      : `Tài khoản của ${you} vừa xoá email nhận thông báo. Từ giờ địa chỉ này không nhận thư của trường nữa.`,
    student
      ? 'Nếu không phải em làm việc này: báo ngay giáo viên chủ nhiệm để được khoá tài khoản và cấp lại mã kích hoạt.'
      : 'Nếu không phải bạn làm việc này: đổi mật khẩu ngay và báo quản trị hệ thống của trường.',
  ];
  return plainNotice(subject, recipientName, lines);
}

function plainNotice(subject: string, recipientName: string, lines: string[]): { subject: string; text: string; html: string } {
  const text = [`Chào ${recipientName},`, '', ...lines, '', 'Trường THPT Phan Văn Hớn – thư tự động, vui lòng không trả lời.'].join('\n');
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f2f6f9;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #dbe4ec">
<tr><td style="background:${NAVY};color:#ffffff;padding:16px 24px;border-radius:14px 14px 0 0;font-weight:600">Trường THPT Phan Văn Hớn</td></tr>
<tr><td style="padding:20px 24px;font-size:14px;color:#1f2933;line-height:1.6">${safe(`Chào ${recipientName},`)}<br>${lines.map((l) => escapeHtml(l)).join('<br>')}</td></tr>
</table></body></html>`;
  return { subject, text, html };
}

// Thư xác minh địa chỉ (không phụ thuộc công tắc email thông báo). Link một lần, hạn 24 giờ.
export function renderVerifyEmail(recipientName: string, verifyUrl: string, forLogin: boolean): { subject: string; text: string; html: string } {
  const subject = `${'[THPT Phan Văn Hớn] '}Xác minh địa chỉ email`;
  const what = forLogin ? 'email đăng nhập của bạn' : 'địa chỉ nhận thông báo của trường';
  const text = [
    `Chào ${recipientName},`,
    '',
    `Bấm link dưới đây để xác minh ${what} (link dùng một lần, hết hạn sau 24 giờ):`,
    verifyUrl,
    '',
    'Email chỉ dùng để nhận thông báo của trường, xoá lúc nào cũng được. Nếu bạn không yêu cầu, hãy bỏ qua thư này.',
    'Trường THPT Phan Văn Hớn – thư tự động, vui lòng không trả lời.',
  ].join('\n');
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f2f6f9;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #dbe4ec">
<tr><td style="background:${NAVY};color:#ffffff;padding:16px 24px;border-radius:14px 14px 0 0;font-weight:600">Trường THPT Phan Văn Hớn</td></tr>
<tr><td style="padding:20px 24px;font-size:14px;color:#1f2933;line-height:1.6">${safe(`Chào ${recipientName},`)}<br>Bấm nút dưới đây để xác minh ${escapeHtml(what)} (link dùng một lần, hết hạn sau 24 giờ).<br><br>
<a href="${escapeHtml(verifyUrl)}" style="display:inline-block;background:${NAVY};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600">Xác minh email</a><br><br>
<span style="font-size:12px;color:${MUTED}">Email chỉ dùng để nhận thông báo của trường, xoá lúc nào cũng được. Nếu bạn không yêu cầu, hãy bỏ qua thư này.</span></td></tr>
</table></body></html>`;
  return { subject, text, html };
}
