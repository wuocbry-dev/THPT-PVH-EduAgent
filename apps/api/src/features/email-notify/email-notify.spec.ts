import {
  categoryAllowed,
  EMAIL_CATEGORIES,
  EMAIL_CATEGORY_KEYS,
  emailSubject,
  excerpt,
  notifyAddress,
  pickChannels,
  portalLinkFor,
  quietHoursSendAt,
  retryDelayMinutes,
  securityAddresses,
  smtpFailureKind,
  STUDENT_RESET_WAIT_HOURS,
  studentResetReadyAt,
} from '@pvh/shared';
import { addressHash, maskEmail, newOpaqueToken, readUnsubscribeToken, tokenHash, unsubscribeToken } from './email-crypto.js';
import { renderNotificationEmail, renderVerifyEmail } from './email-template.js';
import { upcomingOffsets } from './event-reminders.service.js';

const at = (iso: string) => new Date(iso);

describe('email thông báo (bước 43) – địa chỉ và kênh', () => {
  const none = { email: null, emailVerifiedAt: null, notifyEmail: null, notifyEmailVerifiedAt: null, emailPausedAt: null };

  it('chưa xác minh thì không bao giờ có địa chỉ gửi', () => {
    expect(notifyAddress({ ...none, email: 'a@x.vn' })).toBeNull();
    expect(notifyAddress({ ...none, notifyEmail: 'b@x.vn' })).toBeNull();
    expect(notifyAddress({ ...none, email: 'a@x.vn', emailVerifiedAt: new Date() })).toBe('a@x.vn');
  });

  it('email nhận thông báo riêng đã xác minh được ưu tiên; đang tạm ngừng thì không gửi', () => {
    const both = { ...none, email: 'a@x.vn', emailVerifiedAt: new Date(), notifyEmail: 'b@x.vn', notifyEmailVerifiedAt: new Date() };
    expect(notifyAddress(both)).toBe('b@x.vn');
    expect(notifyAddress({ ...both, notifyEmailVerifiedAt: null })).toBe('a@x.vn');
    expect(notifyAddress({ ...both, emailPausedAt: new Date() })).toBeNull();
  });

  it('chọn kênh: chưa liên kết Telegram → email; đã liên kết → chỉ tin quan trọng hoặc khi chọn nhận cả tin thường', () => {
    const base = { category: 'task_assigned' as const, important: false, telegramLinked: false, address: 'a@x.vn', emailEnabled: true, alsoRegular: false };
    expect(pickChannels(base)).toEqual({ web: true, telegram: false, email: true });
    expect(pickChannels({ ...base, telegramLinked: true })).toEqual({ web: true, telegram: true, email: false });
    expect(pickChannels({ ...base, telegramLinked: true, important: true }).email).toBe(true);
    expect(pickChannels({ ...base, telegramLinked: true, alsoRegular: true }).email).toBe(true);
    expect(pickChannels({ ...base, emailEnabled: false }).email).toBe(false);
    expect(pickChannels({ ...base, address: null }).email).toBe(false);
    // Tin không có loại (vd. tiết trống báo học sinh, trao đổi công việc) không bao giờ đi email.
    expect(pickChannels({ ...base, category: null }).email).toBe(false);
  });

  it('danh sách loại tin là danh sách đóng, không có loại nào về điểm, rèn luyện, tổng kết, mã kích hoạt', () => {
    for (const key of EMAIL_CATEGORY_KEYS) {
      expect(key).not.toMatch(/score|grade|diem|conduct|term|adjust|activation|password/i);
      expect(EMAIL_CATEGORIES[key].name).not.toMatch(/điểm|rèn luyện|tổng kết|kích hoạt|mật khẩu/i);
    }
    // Bước 44: thêm đề xuất tài liệu mới và tài liệu tự ẩn của Thư viện số (chỉ library:manage).
    expect(EMAIL_CATEGORY_KEYS).toHaveLength(13);
    expect(categoryAllowed('library_candidates', ['library:submit'])).toBe(false);
    expect(categoryAllowed('library_flag', ['library:manage'])).toBe(true);
  });

  it('loại tin theo vai trò chỉ dành cho người có quyền; cảnh báo hệ thống không tắt được', () => {
    expect(categoryAllowed('contact_new', ['post:approve'])).toBe(true);
    expect(categoryAllowed('contact_new', ['post:create'])).toBe(false);
    expect(categoryAllowed('system_alert', ['system:read'])).toBe(false);
    expect(categoryAllowed('system_alert', ['setting:manage'])).toBe(true);
    expect(categoryAllowed('event_reminder', [])).toBe(true);
    expect(EMAIL_CATEGORIES.system_alert.optOut).toBe(false);
  });

  it('nút "Xem trên cổng" dẫn tới trang có thật trong cổng chính của người nhận', () => {
    expect(portalLinkFor(['STUDENT'], 'event_reminder')).toBe('/hoc-sinh/lich');
    expect(portalLinkFor(['TEACHER'], 'substitution')).toBe('/giao-vien/thoi-khoa-bieu');
    expect(portalLinkFor(['PRINCIPAL'], 'substitution')).toBe('/bgh/day-thay');
    expect(portalLinkFor(['ADMIN'], 'system_alert')).toBe('/admin/loi-he-thong');
    expect(portalLinkFor(['STUDENT'], 'settings')).toBe('/hoc-sinh/ho-so');
    expect(portalLinkFor(['TEACHER'], 'settings')).toBe('/giao-vien/tai-khoan');
    // Cổng không có mục tương ứng → trang chủ của cổng.
    expect(portalLinkFor(['TEACHER'], 'event_reminder')).toBe('/giao-vien');
  });
});

describe('email thông báo (bước 43) – nội dung', () => {
  it('trích ≤ 200 ký tự, bỏ thẻ HTML, cắt theo từ, không cắt đôi chữ có dấu', () => {
    expect(excerpt('<p>Xin <b>chào</b> &amp; hẹn&nbsp;gặp</p><script>alert(1)</script>')).toBe('Xin chào & hẹn gặp');
    const long = 'Thông báo lịch họp phụ huynh '.repeat(20);
    const out = excerpt(long);
    expect(Array.from(out).length).toBeLessThanOrEqual(200);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toMatch(/\s…$/);
    expect(excerpt('😀'.repeat(300)).startsWith('😀')).toBe(true);
    expect(Array.from(excerpt('😀'.repeat(300))).length).toBeLessThanOrEqual(200);
  });

  it('tiêu đề thư có tiền tố trường, "Quan trọng" và độ dài giới hạn', () => {
    expect(emailSubject('Họp  phụ huynh', false)).toBe('[THPT Phan Văn Hớn] Họp phụ huynh');
    expect(emailSubject('Nghỉ học', true)).toBe('[THPT Phan Văn Hớn] Quan trọng: Nghỉ học');
    expect(Array.from(emailSubject('a'.repeat(500), false)).length).toBe(120);
  });

  it('mẫu email escape mọi chữ người dùng nhập và không tự tạo link', () => {
    const mail = renderNotificationEmail({
      recipientName: '<b>Lan</b>',
      categoryName: 'Thông báo quan trọng',
      reason: 'bạn thuộc đối tượng',
      important: true,
      items: [{ title: '<img src=x onerror=alert(1)>', excerpt: 'Xem http://evil.example và @admin', meta: null }],
      subjectTitle: 'Tiêu đề <script>',
      linkUrl: 'https://truong.example/hoc-sinh/thong-bao',
      settingsUrl: 'https://truong.example/hoc-sinh/ho-so',
      unsubscribeUrl: 'https://truong.example/huy-nhan-email?token=abc',
    });
    expect(mail.html).not.toContain('<img src=x');
    expect(mail.html).not.toContain('<b>Lan</b>');
    expect(mail.html).toContain('&lt;img');
    expect(mail.text).not.toContain('http://evil');
    expect(mail.html).not.toContain('http://evil');
    expect(mail.subject.startsWith('[THPT Phan Văn Hớn] Quan trọng:')).toBe(true);
    expect(mail.html).toContain('Không nhận loại tin này nữa');
    const required = renderNotificationEmail({ recipientName: 'A', categoryName: 'Cảnh báo hệ thống', reason: 'r', important: false, items: [], subjectTitle: 't', linkUrl: null, settingsUrl: 's', unsubscribeUrl: null });
    expect(required.html).toContain('Thư bắt buộc theo vai trò');
    expect(renderVerifyEmail('<i>An</i>', 'https://truong.example/xac-minh-email?token=t', false).html).not.toContain('<i>An</i>');
  });
});

describe('email thông báo (bước 43) – giờ yên lặng, lỗi SMTP, mốc nhắc', () => {
  const quiet = { start: '21:00', end: '06:00' };

  it('trong giờ yên lặng (qua nửa đêm, giờ Việt Nam) dời tới lúc hết giờ yên lặng', () => {
    // 22:30 giờ VN = 15:30Z → 06:00 VN hôm sau = 23:00Z
    expect(quietHoursSendAt(at('2026-11-15T15:30:00Z'), quiet).toISOString()).toBe('2026-11-15T23:00:00.000Z');
    // 03:00 VN = 20:00Z hôm trước → 06:00 VN = 23:00Z
    expect(quietHoursSendAt(at('2026-11-15T20:00:00Z'), quiet).toISOString()).toBe('2026-11-15T23:00:00.000Z');
    // 10:00 VN: ngoài giờ yên lặng → gửi ngay
    expect(quietHoursSendAt(at('2026-11-15T03:00:00Z'), quiet).toISOString()).toBe('2026-11-15T03:00:00.000Z');
    expect(quietHoursSendAt(at('2026-11-15T15:30:00Z'), null).toISOString()).toBe('2026-11-15T15:30:00.000Z');
  });

  it('không dời quá mốc muộn nhất (sự kiện sắp bắt đầu) → gửi ngay', () => {
    const now = at('2026-11-15T15:30:00Z');
    expect(quietHoursSendAt(now, quiet, at('2026-11-15T20:00:00Z')).toISOString()).toBe(now.toISOString());
  });

  it('lỗi SMTP 5xx là vĩnh viễn, còn lại là tạm thời; giãn cách thử lại', () => {
    expect(smtpFailureKind({ responseCode: 550 })).toBe('permanent');
    expect(smtpFailureKind({ responseCode: 421 })).toBe('temporary');
    expect(smtpFailureKind({ code: 'ECONNREFUSED' })).toBe('temporary');
    expect(smtpFailureKind(null)).toBe('temporary');
    expect(retryDelayMinutes(1)).toBe(5);
    expect(retryDelayMinutes(2)).toBe(30);
  });

  it('mốc nhắc: chỉ mốc hợp lệ, chưa qua, tối đa 2, không trùng', () => {
    const start = at('2026-11-20T01:00:00Z');
    expect(upcomingOffsets([1440, 60], start, at('2026-11-15T00:00:00Z'))).toEqual([1440, 60]);
    // Còn 2 giờ: mốc 1 ngày đã qua → bỏ (không gửi bù).
    expect(upcomingOffsets([1440, 60], start, at('2026-11-19T23:00:00Z'))).toEqual([60]);
    expect(upcomingOffsets([60, 60, 999, 180, 1440], start, at('2026-11-15T00:00:00Z'))).toEqual([1440, 180]);
  });
});

describe('email thông báo (bước 43) – token', () => {
  const secret = 'x'.repeat(40);

  it('token xác minh là chuỗi ngẫu nhiên, chỉ lưu hash', () => {
    const a = newOpaqueToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newOpaqueToken()).not.toBe(a);
    expect(tokenHash(a)).toHaveLength(64);
    expect(tokenHash(a)).not.toContain(a);
  });

  it('hash địa chỉ phụ thuộc bí mật máy chủ, không phân biệt hoa thường', () => {
    expect(addressHash(secret, 'A@X.vn')).toBe(addressHash(secret, 'a@x.vn '));
    expect(addressHash(secret, 'a@x.vn')).not.toBe(addressHash('y'.repeat(40), 'a@x.vn'));
  });

  it('token huỷ nhận không chứa id hay loại dạng đọc được và chống sửa', () => {
    const t = unsubscribeToken(secret, 123456n, 'event_reminder');
    const raw = Buffer.from(t, 'base64url').toString('latin1');
    expect(t).not.toContain('123456');
    expect(raw).not.toContain('123456');
    expect(raw).not.toContain('event_reminder');
    expect(readUnsubscribeToken(secret, t)).toEqual({ userId: '123456', category: 'event_reminder' });
    expect(readUnsubscribeToken('y'.repeat(40), t)).toBeNull();
    const flipped = Buffer.from(t, 'base64url');
    flipped[flipped.length - 1] ^= 1;
    expect(readUnsubscribeToken(secret, flipped.toString('base64url'))).toBeNull();
    expect(readUnsubscribeToken(secret, 'abc')).toBeNull();
  });

  it('che bớt địa chỉ khi hiển thị', () => {
    expect(maskEmail('nguyenvana@gmail.com')).toBe('ng***@gmail.com');
    expect(maskEmail('a@x.vn')).toBe('a***@x.vn');
    expect(maskEmail('khong-hop-le')).toBe('***');
  });
});

describe('địa chỉ nhận thư bảo mật (link quên mật khẩu, thư báo)', () => {
  const now = at('2026-11-20T00:00:00Z');
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
  const base = { email: null, notifyEmail: 'em@gmail.com', notifyEmailVerifiedAt: hoursAgo(1), student: true };

  it('học sinh: email nhận thông báo vừa xác minh nhận thư báo ngay, link quên mật khẩu chỉ sau 72 giờ', () => {
    expect(securityAddresses(base, 'notice', now)).toEqual(['em@gmail.com']);
    expect(securityAddresses(base, 'reset', now)).toEqual([]);
    expect(securityAddresses({ ...base, notifyEmailVerifiedAt: hoursAgo(STUDENT_RESET_WAIT_HOURS - 0.1) }, 'reset', now)).toEqual([]);
    expect(securityAddresses({ ...base, notifyEmailVerifiedAt: hoursAgo(STUDENT_RESET_WAIT_HOURS) }, 'reset', now)).toEqual(['em@gmail.com']);
    expect(studentResetReadyAt(hoursAgo(1))!.toISOString()).toBe(new Date(now.getTime() + (STUDENT_RESET_WAIT_HOURS - 1) * 3600_000).toISOString());
    expect(studentResetReadyAt(null)).toBeNull();
  });

  it('nhân sự dùng ngay; chưa xác minh thì không bao giờ; email đăng nhập luôn nhận; không lặp địa chỉ', () => {
    expect(securityAddresses({ ...base, student: false }, 'reset', now)).toEqual(['em@gmail.com']);
    expect(securityAddresses({ ...base, notifyEmailVerifiedAt: null }, 'notice', now)).toEqual([]);
    expect(securityAddresses({ ...base, email: 'hs@truong.edu.vn' }, 'reset', now)).toEqual(['hs@truong.edu.vn']);
    expect(securityAddresses({ ...base, email: 'EM@gmail.com', notifyEmailVerifiedAt: hoursAgo(100) }, 'reset', now)).toHaveLength(1);
  });
});
