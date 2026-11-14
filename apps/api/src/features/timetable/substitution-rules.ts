import type { AbsenceSession, PeriodSession, SubstituteCandidateDto, ViewSlotDto } from '@pvh/shared';

// Hàm thuần của dạy thay theo ngày (bước 40), có unit test ở substitution-rules.spec.ts.

export interface AbsenceLike {
  teacherId: string;
  fromDate: string; // YYYY-MM-DD
  toDate: string;
  session: AbsenceSession;
}

// Giáo viên nghỉ trong buổi của tiết này không? (cả ngày, hoặc đúng buổi sáng/chiều của tiết).
export function absentAt(absences: readonly AbsenceLike[], teacherId: string, date: string, session: PeriodSession): boolean {
  return absences.some(
    (a) => a.teacherId === teacherId && a.fromDate <= date && a.toDate >= date && (a.session === 'FULL_DAY' || a.session === session),
  );
}

export interface SubLike {
  period: number;
  classId: string;
  originalTeacherId: string;
  substituteTeacherId: string | null;
}

// Giáo viên `teacherId` có bận tiết (ngày, tiết) không, xét lịch đang hiệu lực, dạy thay đã ghi và nghỉ:
//   - đang nghỉ buổi đó → bận (không bao giờ được chọn dạy thay);
//   - đang dạy thay một lớp khác tiết đó → bận;
//   - có tiết của chính mình tiết đó → bận, TRỪ KHI tiết đó đã có người khác dạy thay (hoặc để trống) VÀ mình không nghỉ.
export function busyAt(
  teacherId: string,
  period: number,
  ownSlots: readonly { period: number; classId: string }[],
  subs: readonly SubLike[],
  absent: boolean,
): boolean {
  if (absent) return true;
  if (subs.some((s) => s.period === period && s.substituteTeacherId === teacherId)) return true;
  const own = ownSlots.filter((s) => s.period === period);
  return own.some((s) => !subs.some((x) => x.period === period && x.classId === s.classId && x.originalTeacherId === teacherId));
}

// Người rảnh xếp theo: cùng môn → cùng tổ → ít tiết dạy thay trong tháng → không khai bận → tên.
export function rankCandidates(list: SubstituteCandidateDto[]): SubstituteCandidateDto[] {
  return [...list].sort(
    (a, b) =>
      Number(b.sameSubject) - Number(a.sameSubject) ||
      Number(b.sameDepartment) - Number(a.sameDepartment) ||
      a.monthCount - b.monthCount ||
      Number(a.declaredBusy) - Number(b.declaredBusy) ||
      a.teacherName.localeCompare(b.teacherName, 'vi'),
  );
}

// Chọn người dạy thay cân bằng cho nhiều tiết: lần lượt từng tiết lấy người đứng đầu (đã tính số tiết vừa giao trong đợt
// này), không giao một người hai tiết cùng lúc. Trả null cho tiết không còn ai rảnh.
export function pickBalanced(
  lessons: readonly { key: string; period: number; date: string; candidates: readonly SubstituteCandidateDto[] }[],
): Map<string, string | null> {
  const extra = new Map<string, number>();
  const taken = new Set<string>();
  const out = new Map<string, string | null>();
  for (const l of lessons) {
    const ranked = rankCandidates(
      l.candidates
        .filter((c) => !taken.has(`${c.teacherId}:${l.date}:${l.period}`))
        .map((c) => ({ ...c, monthCount: c.monthCount + (extra.get(c.teacherId) ?? 0) })),
    );
    const pick = ranked.find((c) => !c.declaredBusy) ?? ranked[0] ?? null;
    out.set(l.key, pick?.teacherId ?? null);
    if (pick) {
      extra.set(pick.teacherId, (extra.get(pick.teacherId) ?? 0) + 1);
      taken.add(`${pick.teacherId}:${l.date}:${l.period}`);
    }
  }
  return out;
}

export interface DaySub {
  period: number;
  classId: string;
  className: string;
  subjectName: string;
  originalTeacherId: string;
  originalTeacherName: string;
  substituteTeacherId: string | null;
  substituteTeacherName: string | null;
  roomName: string | null;
}

// Áp dạy thay (đã lọc: ACTIVE, đúng ngày, tiết gốc còn trong bản đang hiệu lực) lên các tiết của một ngày.
//   - lịch lớp: tiết có người dạy thay hiện tên người dạy thay; tiết trống hiện "lớp tự học";
//   - lịch giáo viên gốc: tiết bị gạch ngang kèm người dạy thay;
//   - lịch người dạy thay: thêm tiết dạy thay.
export function applySubstitutions(
  slots: readonly (ViewSlotDto & { classId?: string })[],
  subs: readonly DaySub[],
  scope: { kind: 'class'; classId: string } | { kind: 'teacher'; teacherId: string },
): ViewSlotDto[] {
  const out: ViewSlotDto[] = [];
  for (const s of slots) {
    const { classId, ...slot } = s;
    const sub = classId ? subs.find((x) => x.period === s.period && x.classId === classId) : undefined;
    if (!sub || slot.fixedName) {
      out.push(slot);
      continue;
    }
    if (scope.kind === 'class') {
      out.push(
        sub.substituteTeacherId
          ? { ...slot, teacherName: sub.substituteTeacherName, substitution: { kind: 'SUBSTITUTE', otherTeacherName: sub.originalTeacherName } }
          : { ...slot, teacherName: null, substitution: { kind: 'FREE', otherTeacherName: sub.originalTeacherName } },
      );
    } else if (sub.originalTeacherId === scope.teacherId) {
      out.push({ ...slot, substitution: { kind: 'REPLACED', otherTeacherName: sub.substituteTeacherName } });
    } else {
      out.push(slot);
    }
  }
  if (scope.kind === 'teacher') {
    for (const sub of subs.filter((x) => x.substituteTeacherId === scope.teacherId)) {
      out.push({
        period: sub.period,
        className: sub.className,
        subjectName: sub.subjectName,
        teacherName: sub.substituteTeacherName,
        roomName: sub.roomName,
        fixedName: null,
        substitution: { kind: 'SUBSTITUTE', otherTeacherName: sub.originalTeacherName },
      });
    }
  }
  return out.sort((a, b) => a.period - b.period);
}

// Tin cho học sinh: các tiết trống của lớp trong một ngày, gom một thông báo.
export function freePeriodsText(className: string, dateText: string, periods: readonly { period: number; subjectName: string }[]): string {
  const list = [...periods].sort((a, b) => a.period - b.period).map((p) => `tiết ${p.period} (${p.subjectName})`);
  return `Ngày ${dateText}, lớp ${className} tự học ${list.join(', ')} vì giáo viên vắng. Các em giữ trật tự, ôn bài theo hướng dẫn của lớp.`;
}
