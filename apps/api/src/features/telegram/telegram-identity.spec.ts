import { identityText, isIdentityText, nameWithRole, roleLabel, whoamiText } from './telegram-identity.js';

describe('telegram-identity', () => {
  it('roleLabel: tên tiếng Việt theo thứ tự cố định, nhiều vai trò nối bằng dấu phẩy', () => {
    expect(roleLabel(['PRINCIPAL'])).toBe('Ban giám hiệu');
    expect(roleLabel(['TEACHER', 'PRINCIPAL'])).toBe('Ban giám hiệu, Giáo viên');
    expect(roleLabel(['STUDENT'])).toBe('Học sinh');
    expect(roleLabel([])).toBe('Chưa có vai trò');
  });

  it('identityText: dòng đầu (hiện trên thanh tin ghim) có họ tên và vai trò, không có email', () => {
    const text = identityText({ fullName: 'Nguyễn Văn A', roles: ['LIBRARIAN'] });
    expect(text.split('\n')[0]).toBe('👤 Nguyễn Văn A – Thủ thư');
    expect(text).toContain('/toi');
    expect(text).not.toContain('@');
    expect(isIdentityText(text)).toBe(true);
    expect(isIdentityText('Liên kết thành công!')).toBe(false);
    expect(isIdentityText(undefined)).toBe(false);
  });

  it('nameWithRole dùng cho lời chào', () => {
    expect(nameWithRole({ fullName: 'Trần B', roles: ['ADMIN'] })).toBe('Trần B (Quản trị hệ thống)');
  });

  it('whoamiText: họ tên, vai trò và cổng chính trên web', () => {
    const text = whoamiText({ fullName: 'Lê C', roles: ['TEACHER'] }, 'https://pvh.edu.vn/');
    expect(text).toContain('Họ tên: Lê C');
    expect(text).toContain('Vai trò: Giáo viên');
    expect(text).toContain('https://pvh.edu.vn/giao-vien');
    expect(text).toContain('/unlink');
    // Nhiều vai trò: cổng ưu tiên cao nhất.
    expect(whoamiText({ fullName: 'D', roles: ['TEACHER', 'PRINCIPAL'] }, 'http://localhost:3000')).toContain('http://localhost:3000/bgh');
  });
});
