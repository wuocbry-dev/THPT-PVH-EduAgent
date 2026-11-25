import { z } from 'zod';

// Chỉ kiểm hình thức ở đây; luật thật (định dạng mã, trùng mã/email, lớp, tổ) là validateRows, dùng chung với nhập Excel (bước 48).
export const rosterCode = z.string().trim().min(1, 'Chưa nhập mã').max(20, 'Mã tối đa 20 ký tự');
export const rosterFullName = z.string().trim().min(1, 'Chưa nhập họ tên').max(120, 'Họ tên tối đa 120 ký tự');
export const rosterId = z.string().regex(/^[1-9][0-9]{0,18}$/, 'Mã không hợp lệ');
export const rosterBirthDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày sinh không hợp lệ')
  .nullable()
  .optional();
export const rosterGender = z.enum(['MALE', 'FEMALE']).nullable().optional();

// POST /roster/classes/:classId/students – thêm một học sinh vào lớp.
export const addStudentSchema = z
  .object({
    code: rosterCode,
    fullName: rosterFullName,
    birthDate: rosterBirthDate,
    gender: rosterGender,
    // Email do nhà trường cấp (tuỳ chọn).
    email: z.string().trim().max(150).nullable().optional(),
  })
  .strict();
export type AddStudentInput = z.infer<typeof addStudentSchema>;

// Hồ sơ giáo viên khi thêm/sửa người dùng có vai trò Giáo viên hoặc bổ sung hồ sơ.
export const teacherProfileSchema = z
  .object({
    code: rosterCode,
    departmentId: rosterId,
    homeroomClassId: rosterId.nullable().optional(),
  })
  .strict();
export type TeacherProfileInput = z.infer<typeof teacherProfileSchema>;

// Hồ sơ học sinh khi bổ sung cho tài khoản có vai trò Học sinh mà thiếu hồ sơ.
export const studentProfileSchema = z
  .object({
    code: rosterCode,
    classId: rosterId,
    birthDate: rosterBirthDate,
    gender: rosterGender,
  })
  .strict();
export type StudentProfileInput = z.infer<typeof studentProfileSchema>;
