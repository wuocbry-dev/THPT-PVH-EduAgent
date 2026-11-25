import { missingProfileOf } from '@pvh/shared';
import { completeProfileSchema, createUserSchema, STUDENT_ROLE_MESSAGE } from './dto/users.dto.js';

// Bước 48: Người dùng → Thêm không còn mật khẩu ban đầu, không có vai trò Học sinh, có Giáo viên thì bắt buộc hồ sơ.
describe('createUserSchema', () => {
  const base = { email: 'a@pvh.edu.vn', fullName: 'Nguyễn A' };
  const teacher = { code: 'GV01', departmentId: '3' };

  it('nhân sự không phải giáo viên: không cần hồ sơ', () => {
    expect(createUserSchema.safeParse({ ...base, roles: ['EDITOR'] }).success).toBe(true);
  });

  it('không còn trường mật khẩu', () => {
    expect(createUserSchema.safeParse({ ...base, roles: ['EDITOR'], password: 'Pvh@2026x' }).success).toBe(false);
  });

  it('không nhận vai trò Học sinh', () => {
    const r = createUserSchema.safeParse({ ...base, roles: ['STUDENT'] });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain(STUDENT_ROLE_MESSAGE);
  });

  it('có Giáo viên thì bắt buộc hồ sơ giáo viên (mã + tổ)', () => {
    expect(createUserSchema.safeParse({ ...base, roles: ['TEACHER'] }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...base, roles: ['TEACHER'], teacher: { code: 'GV01' } }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...base, roles: ['TEACHER', 'PRINCIPAL'], teacher }).success).toBe(true);
    expect(createUserSchema.safeParse({ ...base, roles: ['TEACHER'], teacher: { ...teacher, homeroomClassId: '9' } }).success).toBe(true);
  });
});

describe('completeProfileSchema', () => {
  it('phân biệt hồ sơ giáo viên và học sinh', () => {
    expect(completeProfileSchema.safeParse({ kind: 'TEACHER', code: 'GV01', departmentId: '3' }).success).toBe(true);
    expect(completeProfileSchema.safeParse({ kind: 'STUDENT', code: 'HS01', classId: '4', gender: 'MALE' }).success).toBe(true);
    expect(completeProfileSchema.safeParse({ kind: 'STUDENT', code: 'HS01' }).success).toBe(false);
    expect(completeProfileSchema.safeParse({ kind: 'TEACHER', code: 'GV01', classId: '4' }).success).toBe(false);
  });
});

describe('missingProfileOf', () => {
  it('có vai trò mà thiếu hồ sơ tương ứng', () => {
    expect(missingProfileOf(['TEACHER'], { teacher: false, student: false })).toBe('TEACHER');
    expect(missingProfileOf(['TEACHER', 'PRINCIPAL'], { teacher: true, student: false })).toBeNull();
    expect(missingProfileOf(['STUDENT'], { teacher: false, student: false })).toBe('STUDENT');
    expect(missingProfileOf(['STUDENT'], { teacher: false, student: true })).toBeNull();
    // Hồ sơ giáo viên còn lại sau khi bỏ vai trò (lịch sử) không làm tài khoản bị coi là thiếu gì.
    expect(missingProfileOf(['EDITOR'], { teacher: true, student: false })).toBeNull();
    expect(missingProfileOf(['ADMIN'], { teacher: false, student: false })).toBeNull();
  });
});
