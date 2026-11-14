import { checkFormToken, countLinks, signFormToken } from './contact-rules.js';

describe('liên hệ: chống spam (bước 37)', () => {
  const secret = 'bi-mat-thu';
  const t0 = 1_763_000_000_000;

  it('đếm liên kết trong nội dung', () => {
    expect(countLinks('Xin chào nhà trường')).toBe(0);
    expect(countLinks('Xem http://a.vn và https://b.com/x?y=1, cả www.c.org nữa')).toBe(3);
  });

  it('token đúng chữ ký, đủ thời gian điền, còn hạn thì hợp lệ', () => {
    const token = signFormToken(secret, t0);
    expect(checkFormToken(secret, token, t0 + 5000, 3000, 60_000)).toBe('ok');
    expect(checkFormToken(secret, token, t0 + 1000, 3000, 60_000)).toBe('too_fast');
    expect(checkFormToken(secret, token, t0 + 61_000, 3000, 60_000)).toBe('expired');
  });

  it('token thiếu, sửa thời điểm, sai khoá, thời điểm tương lai đều không hợp lệ', () => {
    const token = signFormToken(secret, t0);
    expect(checkFormToken(secret, undefined, t0 + 5000, 3000, 60_000)).toBe('invalid');
    expect(checkFormToken(secret, token.replace(String(t0), String(t0 - 10_000)), t0 + 5000, 3000, 60_000)).toBe('invalid');
    expect(checkFormToken('khoa-khac', token, t0 + 5000, 3000, 60_000)).toBe('invalid');
    expect(checkFormToken(secret, signFormToken(secret, t0 + 9000), t0, 0, 60_000)).toBe('invalid');
    expect(checkFormToken(secret, 'abc', t0, 0, 60_000)).toBe('invalid');
  });
});
