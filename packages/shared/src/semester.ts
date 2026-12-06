// Học kỳ hiện tại (bước 52): một hàm thuần cho mọi nơi cần "học kỳ bây giờ". Ngày luôn là chuỗi YYYY-MM-DD theo giờ
// Việt Nam: lúc 00:30 ngày đầu học kỳ II ở Việt Nam, giờ UTC vẫn là hôm trước.

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

// Ngày hôm nay (YYYY-MM-DD) theo giờ Việt Nam.
export function vnDateOf(now: Date = new Date()): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export interface SemesterSpan {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

// Học kỳ của năm hiện hành ứng với ngày `today`:
//   1. học kỳ chứa ngày đó;
//   2. không có thì học kỳ SẮP TỚI gần nhất (giữa hai kỳ, trước kỳ I);
//   3. không có nữa thì học kỳ CUỐI (sau kỳ II, trong hè);
//   năm không có học kỳ nào → null.
export function pickSemester<T extends SemesterSpan>(semesters: readonly T[], today: string): T | null {
  if (semesters.length === 0) return null;
  const sorted = [...semesters].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
  const containing = sorted.find((s) => s.startDate <= today && today <= s.endDate);
  if (containing) return containing;
  const upcoming = sorted.find((s) => s.startDate > today);
  if (upcoming) return upcoming;
  return [...sorted].sort((a, b) => a.endDate.localeCompare(b.endDate)).at(-1) ?? null;
}
