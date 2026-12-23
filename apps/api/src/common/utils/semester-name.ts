// Tên học kỳ suy ra từ số học kỳ, không lưu trong CSDL.
export const semesterName = (semester: { number: number }): string => `Học kỳ ${semester.number === 1 ? 'I' : 'II'}`;
