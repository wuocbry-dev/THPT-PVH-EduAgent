import {
  HOMEROOM_PROBLEM_CONSEQUENCE,
  MAX_GRADE_LEVEL,
  nextClassName,
  type ClassSessions,
  type EnrollmentStatus,
  type RolloverClassInput,
  type RolloverGroup,
  type RolloverPlanInput,
  type RolloverPreviewClassDto,
  type RolloverSummaryDto,
} from '@pvh/shared';

// Hàm thuần của trình hướng dẫn chuyển năm học (bước 35): dựng lớp năm mới, gợi ý lớp đích, gợi ý phân công và ghi đè
// định mức, kiểm tra kế hoạch BGH gửi lên, điều kiện hoàn tác. Service chỉ đọc dữ liệu rồi gọi các hàm này.

export const MIN_GRADE_LEVEL = 10;
const DAY_MS = 86_400_000;
export const UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface OldClass {
  id: string;
  name: string;
  gradeLevel: number;
  subjectCombo: string | null;
  sessions: ClassSessions;
  homeroomTeacherId: string | null;
  homeroomName: string | null;
  // Bước 52: chủ nhiệm không còn hoạt động (bị khoá hoặc không còn là giáo viên; homeroomProblem = INACTIVE) và câu hiển thị.
  homeroomInactive: boolean;
  homeroomProblemText: string | null;
}

export interface DraftClass extends RolloverClassInput {
  fromClassName: string | null;
  unusualName: boolean;
  homeroomName: string | null;
}

// Lớp năm mới gợi ý từ lớp năm cũ:
// - lớp kế tiếp (khoá `c<id>`): 10A1 → 11A1, giữ tổ hợp, buổi học, chủ nhiệm (chủ nhiệm không còn hoạt động thì để trống, checkPlan cảnh báo);
// - lớp đầu cấp mới (khoá `n<id>`): cùng tên lớp đầu cấp cũ, trống, chưa có tổ hợp (học sinh mới), chưa có chủ nhiệm.
// Lớp cuối cấp không có lớp kế tiếp.
export function draftClasses(old: OldClass[], minLevel = MIN_GRADE_LEVEL, maxLevel = MAX_GRADE_LEVEL): DraftClass[] {
  const sorted = [...old].sort((a, b) => a.gradeLevel - b.gradeLevel || a.name.localeCompare(b.name, 'vi'));
  const fresh: DraftClass[] = sorted
    .filter((c) => c.gradeLevel === minLevel)
    .map((c) => ({
      key: `n${c.id}`,
      fromClassId: c.id,
      fromClassName: c.name,
      name: c.name,
      gradeLevel: minLevel,
      subjectCombo: null,
      sessions: c.sessions,
      homeroomTeacherId: null,
      homeroomName: null,
      unusualName: false,
    }));
  const promoted: DraftClass[] = sorted.flatMap((c) => {
    const next = nextClassName(c.name, c.gradeLevel, maxLevel);
    if (!next.name) return [];
    const keep = c.homeroomTeacherId && !c.homeroomInactive;
    return [
      {
        key: `c${c.id}`,
        fromClassId: c.id,
        fromClassName: c.name,
        name: next.name,
        gradeLevel: c.gradeLevel + 1,
        subjectCombo: c.subjectCombo,
        sessions: c.sessions,
        homeroomTeacherId: keep ? c.homeroomTeacherId : null,
        homeroomName: keep ? c.homeroomName : null,
        unusualName: next.unusual,
      },
    ];
  });
  return [...fresh, ...promoted];
}

export interface TargetStudent {
  group: RolloverGroup;
  gradeLevel: number;
  fromClassId: string;
  fromClassName: string;
}

// Lớp đích mặc định: lên lớp → lớp kế tiếp của lớp cũ; ở lại → lớp cùng khối cùng tên, không có thì lớp cùng khối đầu tiên.
export function defaultTarget(st: TargetStudent, classes: Pick<RolloverClassInput, 'key' | 'fromClassId' | 'name' | 'gradeLevel'>[]): string | null {
  if (st.group === 'PROMOTE') {
    return classes.find((c) => c.fromClassId === st.fromClassId && c.gradeLevel === st.gradeLevel + 1)?.key ?? null;
  }
  if (st.group === 'REPEAT') {
    const same = classes.filter((c) => c.gradeLevel === st.gradeLevel).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    return (same.find((c) => c.name.trim().toLowerCase() === st.fromClassName.trim().toLowerCase()) ?? same[0])?.key ?? null;
  }
  return null;
}

// Hành động mặc định theo nhóm: lên lớp/ở lại → vào lớp; ra trường; chờ xếp lớp. Không đưa sang → không có dòng.
export function defaultAction(group: RolloverGroup): 'CLASS' | 'PENDING' | 'GRADUATE' | null {
  if (group === 'PROMOTE' || group === 'REPEAT') return 'CLASS';
  if (group === 'GRADUATE') return 'GRADUATE';
  if (group === 'PENDING') return 'PENDING';
  return null;
}

export interface OldAssignment {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  teacherLocked: boolean;
  semesterNumber: number | null;
  periodsPerWeek: number;
}

export interface SuggestedAssignment {
  classKey: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  fromClassName: string;
  semesterNumber: number | null;
  periodsPerWeek: number;
}

// Phân công gợi ý: cùng giáo viên dạy cùng môn ở lớp kế tiếp, số tiết theo định mức khối mới (không có thì giữ số tiết cũ).
// Giáo viên đã khoá thì để trống (ghi lý do). Chỉ là bản gợi ý: BGH bỏ chọn được, sửa tiếp ở trang Phân công.
export function suggestAssignments(
  old: OldAssignment[],
  classes: Pick<RolloverClassInput, 'key' | 'fromClassId' | 'gradeLevel'>[],
  quotaOf: (gradeLevel: number, subjectId: string) => number | null,
  oldLevelOf: (classId: string) => number | undefined,
): { suggestions: SuggestedAssignment[]; skipped: { className: string; subjectName: string; reason: string }[] } {
  const suggestions: SuggestedAssignment[] = [];
  const skipped: { className: string; subjectName: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const a of old) {
    const level = oldLevelOf(a.classId);
    if (level === undefined) continue;
    const target = classes.find((c) => c.fromClassId === a.classId && c.gradeLevel === level + 1);
    if (!target) continue; // lớp cuối cấp: không có lớp kế tiếp
    if (a.teacherLocked) {
      skipped.push({ className: a.className, subjectName: a.subjectName, reason: `Giáo viên ${a.teacherName} đã bị khoá` });
      continue;
    }
    const key = `${target.key}|${a.subjectId}|${a.semesterNumber ?? 'y'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push({
      classKey: target.key,
      subjectId: a.subjectId,
      subjectName: a.subjectName,
      teacherId: a.teacherId,
      teacherName: a.teacherName,
      fromClassName: a.className,
      semesterNumber: a.semesterNumber,
      periodsPerWeek: quotaOf(target.gradeLevel, a.subjectId) ?? a.periodsPerWeek,
    });
  }
  return { suggestions, skipped };
}

// Ghi đè định mức theo lớp: gợi ý gán cho lớp kế tiếp (tổ hợp đi theo nhóm học sinh); lớp cuối cấp không gán được.
export function suggestOverrides<T extends { fromClassId: string }>(
  old: T[],
  classes: Pick<RolloverClassInput, 'key' | 'fromClassId' | 'gradeLevel'>[],
  oldLevelOf: (classId: string) => number | undefined,
): (T & { toClassKey: string | null })[] {
  return old.map((o) => {
    const level = oldLevelOf(o.fromClassId);
    const target = level === undefined ? undefined : classes.find((c) => c.fromClassId === o.fromClassId && c.gradeLevel === level + 1);
    return { ...o, toClassKey: target?.key ?? null };
  });
}

// ───────────── Kiểm tra kế hoạch ─────────────

export interface PlanStudentFact {
  studentId: string;
  studentCode: string;
  fullName: string;
  fromClassId: string;
  fromClassName: string;
  gradeLevel: number;
  status: EnrollmentStatus;
  group: RolloverGroup;
}

export interface PlanFacts {
  fromYear: { name: string; startDate: string; endDate: string };
  existingYearNames: string[];
  oldClassIds: Set<string>;
  gradeLevels: Set<number>;
  students: PlanStudentFact[];
  // inactive: không thoả activeTeacherWhere (bị khoá hoặc không còn vai trò/hồ sơ Giáo viên) – bước 52.
  teachers: Map<string, { name: string; locked: boolean; inactive?: boolean }>;
  // Bước 52: lớp năm cũ (id) có chủ nhiệm không hoạt động → câu hiển thị, để cảnh báo lớp kế tiếp chưa có chủ nhiệm.
  oldHomeroomProblems?: Map<string, { className: string; text: string }>;
  subjectIds: Set<string>;
  maxLevel?: number;
}

export interface PlanCheck {
  errors: string[];
  warnings: string[];
  summary: RolloverSummaryDto;
  classes: RolloverPreviewClassDto[];
}

const norm = (s: string) => s.trim().toLowerCase();

// Kiểm tra toàn bộ kế hoạch (dùng cho xem trước và lại một lần nữa ngay trước khi ghi). Lỗi chặn ghi; cảnh báo chỉ để BGH xem.
export function checkPlan(plan: RolloverPlanInput, facts: PlanFacts, gradeQuotaCount: number): PlanCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const maxLevel = facts.maxLevel ?? MAX_GRADE_LEVEL;

  // Năm học mới
  const y = plan.year;
  if (facts.existingYearNames.some((n) => norm(n) === norm(y.name))) errors.push(`Năm học ${y.name} đã có; đổi tên hoặc xoá năm trống đó ở trang Học vụ`);
  if (y.startDate >= y.endDate) errors.push('Ngày kết thúc năm học mới phải sau ngày bắt đầu');
  if (y.startDate <= facts.fromYear.startDate) errors.push(`Năm học mới phải bắt đầu sau ngày bắt đầu năm học ${facts.fromYear.name}`);
  if (y.startDate <= facts.fromYear.endDate) warnings.push(`Năm học mới bắt đầu trước khi năm học ${facts.fromYear.name} kết thúc`);
  const numbers = y.semesters.map((s) => s.number).sort((a, b) => a - b);
  if (numbers.join(',') !== '1,2') errors.push('Năm học mới cần đúng hai học kỳ (I và II)');
  const sems = [...y.semesters].sort((a, b) => a.number - b.number);
  for (const s of sems) {
    if (s.startDate > s.endDate) errors.push(`${s.name}: ngày kết thúc phải sau ngày bắt đầu`);
    if (s.startDate < y.startDate || s.endDate > y.endDate) errors.push(`${s.name} phải nằm trong năm học mới`);
  }
  if (sems.length === 2 && sems[1]!.startDate <= sems[0]!.endDate) errors.push('Học kỳ II phải bắt đầu sau khi học kỳ I kết thúc');

  // Lớp năm mới
  const classByKey = new Map<string, RolloverClassInput>();
  const names = new Map<string, string>();
  if (plan.classes.length === 0) errors.push('Năm học mới chưa có lớp nào');
  for (const c of plan.classes) {
    if (classByKey.has(c.key)) errors.push(`Khoá lớp ${c.key} bị trùng`);
    classByKey.set(c.key, c);
    const n = norm(c.name);
    if (!n) errors.push('Có lớp chưa đặt tên');
    else if (names.has(n)) errors.push(`Tên lớp ${c.name} bị trùng`);
    else names.set(n, c.key);
    if (!new RegExp(`^${c.gradeLevel}\\s*\\S`).test(n)) errors.push(`Lớp ${c.name}: tên lớp phải bắt đầu bằng số khối ${c.gradeLevel}`);
    if (!facts.gradeLevels.has(c.gradeLevel)) errors.push(`Lớp ${c.name}: khối ${c.gradeLevel} không tồn tại`);
    if (c.fromClassId && !facts.oldClassIds.has(c.fromClassId)) errors.push(`Lớp ${c.name}: lớp năm cũ không thuộc năm học ${facts.fromYear.name}`);
    if (c.homeroomTeacherId) {
      const t = facts.teachers.get(c.homeroomTeacherId);
      if (!t) errors.push(`Lớp ${c.name}: giáo viên chủ nhiệm không tồn tại`);
      else if (t.locked) errors.push(`Lớp ${c.name}: giáo viên chủ nhiệm ${t.name} đã bị khoá`);
      else if (t.inactive) errors.push(`Lớp ${c.name}: ${t.name} không còn là giáo viên nên không chủ nhiệm được`);
    }
  }
  // Bước 52: lớp kế tiếp của lớp có chủ nhiệm không hoạt động, và lớp chưa có chủ nhiệm (không ai nhập được rèn luyện).
  for (const c of plan.classes) {
    const old = c.fromClassId ? facts.oldHomeroomProblems?.get(c.fromClassId) : undefined;
    if (old && !c.homeroomTeacherId) warnings.push(`Lớp ${c.name}: lớp ${old.className} năm cũ có ${lowerFirst(old.text)}, nên chưa mang chủ nhiệm sang; hãy gán chủ nhiệm mới`);
  }
  const noHomeroom = plan.classes.filter((c) => !c.homeroomTeacherId).map((c) => c.name);
  if (noHomeroom.length > 0) {
    warnings.push(`${noHomeroom.length} lớp chưa có chủ nhiệm (${noHomeroom.slice(0, 20).join(', ')}${noHomeroom.length > 20 ? '…' : ''}): ${HOMEROOM_PROBLEM_CONSEQUENCE}`);
  }
  const homerooms = new Map<string, string[]>();
  for (const c of plan.classes) if (c.homeroomTeacherId) homerooms.set(c.homeroomTeacherId, [...(homerooms.get(c.homeroomTeacherId) ?? []), c.name]);
  for (const [tid, list] of homerooms) if (list.length > 1) warnings.push(`${facts.teachers.get(tid)?.name ?? 'Một giáo viên'} chủ nhiệm ${list.length} lớp: ${list.join(', ')}`);

  // Học sinh
  const factById = new Map(facts.students.map((s) => [s.studentId, s]));
  const placed = new Map<string, RolloverPlanInput['students'][number]>();
  for (const st of plan.students) {
    const f = factById.get(st.studentId);
    if (!f) {
      errors.push('Có học sinh không thuộc năm học cũ');
      continue;
    }
    if (placed.has(st.studentId)) errors.push(`${f.studentCode} xuất hiện hai lần`);
    placed.set(st.studentId, st);
    if (f.status !== 'STUDYING') errors.push(`${f.studentCode} đã nghỉ học hoặc chuyển trường, không đưa sang năm mới`);
    if (st.action === 'GRADUATE' && f.gradeLevel < maxLevel) errors.push(`${f.studentCode} không học lớp ${maxLevel}, không ra trường được`);
    if (st.action === 'CLASS') {
      const target = st.classKey ? classByKey.get(st.classKey) : undefined;
      if (!target) errors.push(`${f.studentCode} (${f.fullName}) chưa chọn lớp năm mới`);
      else if (target.gradeLevel !== f.gradeLevel && target.gradeLevel !== f.gradeLevel + 1) {
        warnings.push(`${f.studentCode} học lớp ${f.fromClassName}, được xếp vào ${target.name} (khối ${target.gradeLevel})`);
      }
    }
  }
  for (const f of facts.students) {
    if (f.status === 'STUDYING' && !placed.has(f.studentId)) errors.push(`Chưa xếp ${f.studentCode} (${f.fullName}, lớp ${f.fromClassName})`);
  }

  // Ghi đè định mức, phân công
  const overrideKeys = new Set<string>();
  for (const o of plan.overrides) {
    const target = classByKey.get(o.toClassKey);
    if (!target) errors.push('Ghi đè định mức gán cho lớp không có trong năm mới');
    if (!facts.oldClassIds.has(o.fromClassId)) errors.push('Ghi đè định mức của lớp không thuộc năm học cũ');
    if (!facts.subjectIds.has(o.subjectId)) errors.push('Ghi đè định mức của môn không tồn tại');
    const k = `${o.toClassKey}|${o.subjectId}`;
    if (overrideKeys.has(k)) errors.push(`Lớp ${target?.name ?? ''} có hai ghi đè định mức cùng một môn`);
    overrideKeys.add(k);
  }
  const assignmentKeys = new Set<string>();
  const wholeYear = new Set<string>();
  const bySemester = new Set<string>();
  for (const a of plan.assignments) {
    const target = classByKey.get(a.classKey);
    const t = facts.teachers.get(a.teacherId);
    if (!target) errors.push('Phân công gợi ý cho lớp không có trong năm mới');
    if (!facts.subjectIds.has(a.subjectId)) errors.push('Phân công gợi ý của môn không tồn tại');
    if (!t) errors.push('Phân công gợi ý của giáo viên không tồn tại');
    else if (t.locked) errors.push(`Giáo viên ${t.name} đã bị khoá, không phân công được`);
    if (a.semesterNumber !== null && a.semesterNumber !== 1 && a.semesterNumber !== 2) errors.push('Phân công theo học kỳ chỉ nhận học kỳ I hoặc II');
    const base = `${a.classKey}|${a.subjectId}`;
    const k = `${base}|${a.semesterNumber ?? 'y'}`;
    if (assignmentKeys.has(k)) errors.push(`Lớp ${target?.name ?? ''} có hai phân công cùng môn, cùng phạm vi`);
    assignmentKeys.add(k);
    (a.semesterNumber === null ? wholeYear : bySemester).add(base);
  }
  for (const base of wholeYear) if (bySemester.has(base)) errors.push(`Lớp ${classByKey.get(base.split('|')[0]!)?.name ?? ''} có phân công cả năm và theo học kỳ cùng một môn`);

  // Tóm tắt và danh sách từng lớp
  const summary: RolloverSummaryDto = {
    promote: 0,
    repeat: 0,
    pending: 0,
    graduate: 0,
    left: facts.students.filter((s) => s.status !== 'STUDYING').length,
    reassigned: 0,
    classes: plan.classes.length,
    gradeQuotas: plan.copyGradeQuotas ? gradeQuotaCount : 0,
    overrides: plan.overrides.length,
    assignments: plan.assignments.length,
  };
  const previewByKey = new Map<string, RolloverPreviewClassDto>(
    plan.classes.map((c) => [c.key, { key: c.key, name: c.name, gradeLevel: c.gradeLevel, homeroomName: c.homeroomTeacherId ? (facts.teachers.get(c.homeroomTeacherId)?.name ?? null) : null, students: [] }]),
  );
  const classesForTarget = plan.classes;
  for (const st of plan.students) {
    const f = factById.get(st.studentId);
    if (!f || f.status !== 'STUDYING') continue;
    if (st.action === 'PENDING') summary.pending++;
    else if (st.action === 'GRADUATE') summary.graduate++;
    else {
      const target = st.classKey ? classByKey.get(st.classKey) : undefined;
      if (target && target.gradeLevel > f.gradeLevel) summary.promote++;
      else summary.repeat++;
    }
    const suggested = defaultAction(f.group);
    const suggestedKey = defaultTarget(f, classesForTarget);
    if (st.action !== suggested || (st.action === 'CLASS' && st.classKey !== suggestedKey)) summary.reassigned++;
    if (st.action === 'CLASS' && st.classKey) {
      previewByKey.get(st.classKey)?.students.push({
        studentId: f.studentId,
        studentCode: f.studentCode,
        fullName: f.fullName,
        fromClassName: f.fromClassName,
        reassigned: st.classKey !== suggestedKey,
      });
    }
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)], summary, classes: [...previewByKey.values()] };
}

// Ngày ghi `left_at` cho em ra trường: ngày chuyển, nhưng không sớm hơn ngày sau cuối năm học cũ, để em vẫn tính là học
// trọn năm cũ (studyingAt/enrolledThroughYear) dù BGH chuyển năm trước ngày kết thúc.
export function graduateLeftAt(today: string, yearEnd: string): string {
  const next = new Date(new Date(`${yearEnd}T00:00:00.000Z`).getTime() + DAY_MS).toISOString().slice(0, 10);
  return today > next ? today : next;
}

// Tài khoản em ra trường khoá khi đủ N ngày kể từ left_at.
export function graduateLockDue(leftAt: string, days: number, today: string): boolean {
  const due = new Date(new Date(`${leftAt}T00:00:00.000Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
  return today >= due;
}

// ───────────── Hoàn tác ─────────────

export interface Snapshot {
  classes: { id: string; name: string; homeroomTeacherId: string | null; subjectCombo: string | null; sessions: string }[];
  enrollmentIds: string[];
  gradeQuotas: { id: string; periodsPerWeek: number }[];
  classQuotas: { id: string; periodsPerWeek: number }[];
  assignments: { id: string; teacherId: string; periodsPerWeek: number; semesterId: string | null }[];
}

export interface UndoFacts {
  performedAt: Date;
  now: Date;
  undone: boolean;
  toYearIsCurrent: boolean;
  laterRollover: boolean;
  snapshot: Snapshot;
  current: Snapshot & { enrollmentsNotStudying: number };
  // Số dòng dữ liệu mới của năm mới, theo tên hiển thị (đợt thi, thời khoá biểu…); > 0 là chặn.
  newData: Record<string, number>;
}

// So từng dòng theo nội dung, không phụ thuộc thứ tự khoá (ảnh chụp lưu ở JSONB, PostgreSQL tự sắp lại khoá).
const stable = (r: object) => JSON.stringify(Object.entries(r).sort(([a], [b]) => a.localeCompare(b)));
function sameRows<T extends { id: string }>(a: T[], b: T[]): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map((r) => [r.id, stable(r)]));
  return b.every((r) => byId.get(r.id) === stable(r));
}

const sortRows = <T extends { id: string }>(rows: T[]) => [...rows].sort((x, y) => x.id.localeCompare(y.id)).map((r) => ({ ...r }));

// Lý do không hoàn tác được (rỗng = hoàn tác được): quá 24 giờ, năm mới không còn hiện hành, hoặc đã có dữ liệu mới
// (lớp, học sinh, phân công, định mức bị sửa/thêm sau khi chuyển; đợt thi, thời khoá biểu, rèn luyện, điều chỉnh…).
export function undoBlockers(f: UndoFacts): string[] {
  if (f.undone) return ['Lần chuyển năm học này đã được hoàn tác'];
  const out: string[] = [];
  if (f.now.getTime() - f.performedAt.getTime() > UNDO_WINDOW_MS) out.push('Đã quá 24 giờ kể từ khi chuyển năm học');
  if (!f.toYearIsCurrent) out.push('Năm học mới không còn là năm hiện hành');
  if (f.laterRollover) out.push('Đã có lần chuyển năm học sau lần này');
  const pick = <T extends { id: string }>(rows: T[]) => sortRows(rows);
  if (!sameRows(pick(f.snapshot.classes), pick(f.current.classes))) out.push('Lớp năm mới đã được thêm, xoá hoặc sửa');
  const enrolled = new Set(f.snapshot.enrollmentIds);
  if (f.current.enrollmentIds.length !== enrolled.size || f.current.enrollmentIds.some((id) => !enrolled.has(id))) {
    out.push('Đã có học sinh được thêm, bớt hoặc chuyển lớp ở năm mới');
  } else if (f.current.enrollmentsNotStudying > 0) {
    out.push('Đã có học sinh nghỉ học ở năm mới');
  }
  if (!sameRows(pick(f.snapshot.assignments), pick(f.current.assignments))) out.push('Phân công giảng dạy năm mới đã được sửa tay');
  if (!sameRows(pick(f.snapshot.gradeQuotas), pick(f.current.gradeQuotas)) || !sameRows(pick(f.snapshot.classQuotas), pick(f.current.classQuotas))) {
    out.push('Định mức tiết năm mới đã được sửa');
  }
  for (const [label, count] of Object.entries(f.newData)) if (count > 0) out.push(`Năm mới đã có ${count} ${label}`);
  return out;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
