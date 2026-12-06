import { homeroomProblem, homeroomProblemText } from './homeroom.js';

// Bước 52: lớp có chủ nhiệm hoạt động (chủ nhiệm thoả activeTeacherWhere: hồ sơ + vai trò Giáo viên + chưa khoá).
describe('homeroomProblem', () => {
  const teacher = (over: Partial<{ status: string; teacherProfile: unknown; roles: { role: { code: string } }[] }> = {}) => ({
    fullName: 'Trần Thị B',
    status: 'ACTIVE',
    teacherProfile: { userId: 1n },
    roles: [{ role: { code: 'TEACHER' } }],
    ...over,
  });

  it('chưa gán chủ nhiệm → NONE', () => {
    expect(homeroomProblem({ homeroomTeacherId: null, homeroomTeacher: null })).toBe('NONE');
    expect(homeroomProblemText({ homeroomTeacherId: null, homeroomTeacher: null })).toBe('Chưa có chủ nhiệm');
  });

  it('chủ nhiệm bị khoá → INACTIVE', () => {
    const cls = { homeroomTeacherId: 1n, homeroomTeacher: teacher({ status: 'LOCKED' }) };
    expect(homeroomProblem(cls)).toBe('INACTIVE');
    expect(homeroomProblemText(cls)).toBe('Chủ nhiệm đã bị khoá (Trần Thị B)');
  });

  it('chủ nhiệm mất vai trò hoặc hồ sơ Giáo viên → INACTIVE', () => {
    const noRole = { homeroomTeacherId: 1n, homeroomTeacher: teacher({ roles: [{ role: { code: 'EDITOR' } }] }) };
    expect(homeroomProblem(noRole)).toBe('INACTIVE');
    expect(homeroomProblemText(noRole)).toBe('Chủ nhiệm không còn là giáo viên (Trần Thị B)');
    expect(homeroomProblem({ homeroomTeacherId: 1n, homeroomTeacher: teacher({ teacherProfile: null }) })).toBe('INACTIVE');
  });

  it('bình thường (kể cả tài khoản chờ kích hoạt) → null', () => {
    expect(homeroomProblem({ homeroomTeacherId: 1n, homeroomTeacher: teacher() })).toBeNull();
    expect(homeroomProblem({ homeroomTeacherId: 1n, homeroomTeacher: teacher({ status: 'PENDING' }) })).toBeNull();
    expect(homeroomProblemText({ homeroomTeacherId: 1n, homeroomTeacher: teacher() })).toBeNull();
  });
});
