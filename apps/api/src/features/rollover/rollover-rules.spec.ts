import { lowElectives, nextClassName, rolloverGroup, shiftIsoDay, suggestYearName, type RolloverPlanInput } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { enrolledThroughYear } from '../academic/enrollment.js';
import { isClosedYear } from '../academic/school-year-guard.js';
import {
  checkPlan,
  defaultTarget,
  draftClasses,
  graduateLeftAt,
  graduateLockDue,
  suggestAssignments,
  suggestOverrides,
  undoBlockers,
  type OldClass,
  type PlanFacts,
} from './rollover-rules.js';
import { contentItems, items, summaryOf, type YearContent } from './rollover-items.js';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('nextClassName', () => {
  it('10A1 → 11A1, 11A1 → 12A1, "11 Toán" → "12 Toán"', () => {
    expect(nextClassName('10A1', 10)).toEqual({ name: '11A1', unusual: false });
    expect(nextClassName('11A1', 11)).toEqual({ name: '12A1', unusual: false });
    expect(nextClassName('11 Toán', 11)).toEqual({ name: '12 Toán', unusual: false });
  });
  it('lớp 12 không có lớp kế tiếp', () => {
    expect(nextClassName('12A1', 12)).toEqual({ name: null, unusual: false });
  });
  it('tên lạ (không bắt đầu bằng số khối) giữ nguyên tên và đánh dấu để kiểm tra', () => {
    expect(nextClassName('Chuyên Toán', 10)).toEqual({ name: 'Chuyên Toán', unusual: true });
    expect(nextClassName('11A1', 10)).toEqual({ name: '11A1', unusual: true }); // số trong tên khác khối của lớp
    expect(nextClassName('  10A2 ', 10)).toEqual({ name: '11A2', unusual: false });
  });
});

describe('rolloverGroup', () => {
  const g = (status: Parameters<typeof rolloverGroup>[0]['status'], outcome: Parameters<typeof rolloverGroup>[0]['outcome'], gradeLevel = 10) =>
    rolloverGroup({ status, outcome, gradeLevel });
  it('lên lớp ở khối 10, 11; lớp 12 lên lớp / hoàn thành → ra trường', () => {
    expect(g('STUDYING', 'LEN_LOP', 10)).toBe('PROMOTE');
    expect(g('STUDYING', 'LEN_LOP', 11)).toBe('PROMOTE');
    expect(g('STUDYING', 'LEN_LOP', 12)).toBe('GRADUATE');
    expect(g('STUDYING', 'HOAN_THANH', 12)).toBe('GRADUATE');
  });
  it('ở lại lớp (kể cả lớp 12)', () => {
    expect(g('STUDYING', 'O_LAI_LOP', 10)).toBe('REPEAT');
    expect(g('STUDYING', 'O_LAI_LOP', 12)).toBe('REPEAT');
  });
  it('chờ kiểm tra lại / rèn luyện hè / chưa có kết quả → chờ xếp lớp', () => {
    expect(g('STUDYING', 'KIEM_TRA_LAI')).toBe('PENDING');
    expect(g('STUDYING', 'REN_LUYEN_HE')).toBe('PENDING');
    expect(g('STUDYING', 'KIEM_TRA_LAI_REN_LUYEN_HE', 12)).toBe('PENDING');
    expect(g('STUDYING', null)).toBe('PENDING');
  });
  it('đã nghỉ, chuyển trường → không đưa sang, kể cả khi có kết quả', () => {
    expect(g('DROPPED', 'LEN_LOP')).toBe('LEFT');
    expect(g('TRANSFERRED_OUT', null)).toBe('LEFT');
    expect(g('GRADUATED', 'HOAN_THANH', 12)).toBe('LEFT');
  });
});

describe('gợi ý năm học, ngày, môn lựa chọn', () => {
  it('suggestYearName', () => {
    expect(suggestYearName('2026-2027')).toBe('2027-2028');
    expect(suggestYearName('Năm thử')).toBe('Năm thử (mới)');
  });
  it('shiftIsoDay: cộng năm, 29/02 sang năm không nhuận thành 28/02', () => {
    expect(shiftIsoDay('2026-09-05', 1)).toBe('2027-09-05');
    expect(shiftIsoDay('2028-02-29', 1)).toBe('2029-02-28');
  });
  it('lowElectives đếm môn có ĐTB dưới mốc (bỏ môn chưa có ĐTB)', () => {
    expect(lowElectives([{ average: 4.9 }, { average: 5 }, { average: null }, { average: 3 }], 5)).toBe(2);
    expect(lowElectives([{ average: 5.4 }], 5.5)).toBe(1);
  });
});

describe('năm cũ chỉ đọc và học trọn năm', () => {
  it('isClosedYear: năm kết thúc trước năm hiện hành, hoặc năm đi của lần chuyển; năm tương lai / năm phụ chồng lên vẫn sửa được', () => {
    const current = { startDate: d('2027-09-05') };
    expect(isClosedYear({ isCurrent: false, endDate: d('2027-05-31') }, current)).toBe(true);
    expect(isClosedYear({ isCurrent: true, endDate: d('2028-05-31') }, current)).toBe(false);
    expect(isClosedYear({ isCurrent: false, endDate: d('2029-05-31') }, current)).toBe(false);
    expect(isClosedYear({ isCurrent: false, endDate: d('2100-12-31') }, current)).toBe(false); // năm phụ chồng lên năm hiện hành
    expect(isClosedYear({ isCurrent: false, endDate: d('2027-10-01') }, current, true)).toBe(true); // năm mới bắt đầu trước khi năm cũ kết thúc
    expect(isClosedYear({ isCurrent: false, endDate: d('2027-05-31') }, null)).toBe(false);
  });
  it('enrolledThroughYear: đang học, ra trường, rời trường sau cuối năm → học trọn năm; rời trước/đúng ngày cuối → không', () => {
    const end = d('2027-05-31');
    expect(enrolledThroughYear({ status: 'STUDYING', leftAt: null }, end)).toBe(true);
    expect(enrolledThroughYear({ status: 'GRADUATED', leftAt: d('2027-06-01') }, end)).toBe(true);
    expect(enrolledThroughYear({ status: 'DROPPED', leftAt: d('2027-07-15') }, end)).toBe(true);
    expect(enrolledThroughYear({ status: 'DROPPED', leftAt: d('2027-05-31') }, end)).toBe(false);
    expect(enrolledThroughYear({ status: 'TRANSFERRED_OUT', leftAt: d('2027-01-10') }, end)).toBe(false);
    expect(enrolledThroughYear({ status: 'DROPPED', leftAt: null }, end)).toBe(false);
  });
  it('graduateLeftAt không sớm hơn ngày sau cuối năm cũ; graduateLockDue sau đủ N ngày', () => {
    expect(graduateLeftAt('2027-05-20', '2027-05-31')).toBe('2027-06-01');
    expect(graduateLeftAt('2027-08-01', '2027-05-31')).toBe('2027-08-01');
    expect(graduateLockDue('2027-08-01', 30, '2027-08-30')).toBe(false);
    expect(graduateLockDue('2027-08-01', 30, '2027-08-31')).toBe(true);
    expect(graduateLockDue('2027-08-01', 0, '2027-08-01')).toBe(true);
  });
});

const OLD: OldClass[] = [
  { id: '1', name: '10A1', gradeLevel: 10, subjectCombo: 'KHTN', sessions: 'BOTH', homeroomTeacherId: 't1', homeroomName: 'Cô A', homeroomInactive: false, homeroomProblemText: null },
  { id: '2', name: '11A1', gradeLevel: 11, subjectCombo: 'KHXH', sessions: 'MORNING', homeroomTeacherId: 't2', homeroomName: 'Thầy B', homeroomInactive: true, homeroomProblemText: 'Chủ nhiệm đã bị khoá (Thầy B)' },
  { id: '3', name: '12A1', gradeLevel: 12, subjectCombo: 'KHTN', sessions: 'BOTH', homeroomTeacherId: 't3', homeroomName: 'Cô C', homeroomInactive: false, homeroomProblemText: null },
];

describe('draftClasses / defaultTarget', () => {
  const classes = draftClasses(OLD);
  it('lớp 10 mới trống, chưa có tổ hợp; lớp kế tiếp giữ tổ hợp, buổi, chủ nhiệm (không còn hoạt động thì bỏ); lớp 12 không có lớp kế tiếp', () => {
    expect(classes.map((c) => [c.key, c.name, c.gradeLevel])).toEqual([
      ['n1', '10A1', 10],
      ['c1', '11A1', 11],
      ['c2', '12A1', 12],
    ]);
    expect(classes[0]).toMatchObject({ subjectCombo: null, homeroomTeacherId: null });
    expect(classes[1]).toMatchObject({ subjectCombo: 'KHTN', homeroomTeacherId: 't1', sessions: 'BOTH' });
    expect(classes[2]).toMatchObject({ subjectCombo: 'KHXH', homeroomTeacherId: null, sessions: 'MORNING' });
  });
  it('lên lớp → lớp kế tiếp; ở lại → lớp cùng khối cùng tên; chờ / ra trường → không có lớp', () => {
    expect(defaultTarget({ group: 'PROMOTE', gradeLevel: 10, fromClassId: '1', fromClassName: '10A1' }, classes)).toBe('c1');
    expect(defaultTarget({ group: 'REPEAT', gradeLevel: 10, fromClassId: '1', fromClassName: '10A1' }, classes)).toBe('n1');
    expect(defaultTarget({ group: 'REPEAT', gradeLevel: 12, fromClassId: '3', fromClassName: '12A1' }, classes)).toBe('c2');
    expect(defaultTarget({ group: 'REPEAT', gradeLevel: 11, fromClassId: '2', fromClassName: '11A9' }, classes)).toBe('c1'); // không cùng tên: lớp đầu tiên của khối
    expect(defaultTarget({ group: 'PENDING', gradeLevel: 10, fromClassId: '1', fromClassName: '10A1' }, classes)).toBeNull();
    expect(defaultTarget({ group: 'GRADUATE', gradeLevel: 12, fromClassId: '3', fromClassName: '12A1' }, classes)).toBeNull();
  });
});

describe('suggestAssignments / suggestOverrides', () => {
  const classes = draftClasses(OLD);
  const levelOf = (id: string) => OLD.find((c) => c.id === id)?.gradeLevel;
  const a = (classId: string, teacherLocked = false, semesterNumber: number | null = null) => ({
    classId,
    className: OLD.find((c) => c.id === classId)!.name,
    subjectId: 's1',
    subjectName: 'Toán',
    teacherId: 'tx',
    teacherName: 'Thầy X',
    teacherLocked,
    semesterNumber,
    periodsPerWeek: 3,
  });
  it('cùng giáo viên, cùng môn, lớp kế tiếp; số tiết theo định mức khối mới; lớp 12 bỏ; giáo viên khoá để trống', () => {
    const { suggestions, skipped } = suggestAssignments([a('1'), a('2', true), a('3')], classes, (level) => (level === 11 ? 4 : null), levelOf);
    expect(suggestions).toEqual([expect.objectContaining({ classKey: 'c1', teacherId: 'tx', periodsPerWeek: 4, semesterNumber: null })]);
    expect(skipped).toEqual([{ className: '11A1', subjectName: 'Toán', reason: 'Giáo viên Thầy X đã bị khoá' }]);
  });
  it('không có định mức khối mới thì giữ số tiết cũ; theo học kỳ giữ số học kỳ', () => {
    const { suggestions } = suggestAssignments([a('1', false, 2)], classes, () => null, levelOf);
    expect(suggestions[0]).toMatchObject({ periodsPerWeek: 3, semesterNumber: 2 });
  });
  it('ghi đè định mức gợi ý cho lớp kế tiếp; lớp 12 không gán được', () => {
    const out = suggestOverrides([{ fromClassId: '1' }, { fromClassId: '3' }], classes, levelOf);
    expect(out.map((o) => o.toClassKey)).toEqual(['c1', null]);
  });
});

describe('checkPlan', () => {
  const classes = draftClasses(OLD).map(({ fromClassName: _f, unusualName: _u, homeroomName: _h, ...c }) => c);
  const facts: PlanFacts = {
    fromYear: { name: '2026-2027', startDate: '2026-09-05', endDate: '2027-05-31' },
    existingYearNames: ['2026-2027'],
    oldClassIds: new Set(['1', '2', '3']),
    gradeLevels: new Set([10, 11, 12]),
    students: [
      { studentId: '101', studentCode: 'HS1', fullName: 'An', fromClassId: '1', fromClassName: '10A1', gradeLevel: 10, status: 'STUDYING', group: 'PROMOTE' },
      { studentId: '102', studentCode: 'HS2', fullName: 'Bình', fromClassId: '1', fromClassName: '10A1', gradeLevel: 10, status: 'STUDYING', group: 'REPEAT' },
      { studentId: '103', studentCode: 'HS3', fullName: 'Chi', fromClassId: '3', fromClassName: '12A1', gradeLevel: 12, status: 'STUDYING', group: 'GRADUATE' },
      { studentId: '104', studentCode: 'HS4', fullName: 'Dũng', fromClassId: '2', fromClassName: '11A1', gradeLevel: 11, status: 'STUDYING', group: 'PENDING' },
      { studentId: '105', studentCode: 'HS5', fullName: 'Em', fromClassId: '2', fromClassName: '11A1', gradeLevel: 11, status: 'DROPPED', group: 'LEFT' },
    ],
    teachers: new Map([
      ['t1', { name: 'Cô A', locked: false }],
      ['t9', { name: 'Thầy Z', locked: true }],
      ['t8', { name: 'Cô Y', locked: false, inactive: true }],
    ]),
    oldHomeroomProblems: new Map([['2', { className: '11A1', text: 'Chủ nhiệm đã bị khoá (Thầy B)' }]]),
    subjectIds: new Set(['s1']),
  };
  const base = (): RolloverPlanInput => ({
    skips: [],
    year: {
      name: '2027-2028',
      startDate: '2027-09-05',
      endDate: '2028-05-31',
      semesters: [
        { number: 1, name: 'Học kỳ I', startDate: '2027-09-05', endDate: '2028-01-15' },
        { number: 2, name: 'Học kỳ II', startDate: '2028-01-20', endDate: '2028-05-31' },
      ],
    },
    classes,
    students: [
      { studentId: '101', action: 'CLASS', classKey: 'c1', note: null },
      { studentId: '102', action: 'CLASS', classKey: 'n1', note: null },
      { studentId: '103', action: 'GRADUATE', classKey: null, note: null },
      { studentId: '104', action: 'PENDING', classKey: null, note: null },
    ],
    copyGradeQuotas: true,
    overrides: [],
    assignments: [{ classKey: 'c1', subjectId: 's1', teacherId: 't1', semesterNumber: null, periodsPerWeek: 4 }],
  });

  it('kế hoạch gợi ý hợp lệ; tóm tắt đúng từng nhóm, em đã nghỉ không đưa sang', () => {
    const r = checkPlan(base(), facts, 12);
    expect(r.errors).toEqual([]);
    expect(r.summary).toMatchObject({ promote: 1, repeat: 1, graduate: 1, pending: 1, left: 1, reassigned: 0, classes: 3, gradeQuotas: 12, assignments: 1 });
    expect(r.classes.find((c) => c.key === 'c1')!.students.map((s) => s.studentCode)).toEqual(['HS1']);
  });

  it('xếp lại khác lớp gợi ý (vd. theo tổ hợp) được đếm, có cảnh báo khi khác khối', () => {
    const plan = base();
    plan.students[0] = { studentId: '101', action: 'CLASS', classKey: 'c2', note: 'Xếp lại theo tổ hợp' };
    const r = checkPlan(plan, facts, 0);
    expect(r.errors).toEqual([]);
    expect(r.summary.reassigned).toBe(1);
    expect(r.warnings.join(' ')).toMatch(/HS1.*12A1/);
    expect(r.classes.find((c) => c.key === 'c2')!.students[0]).toMatchObject({ studentCode: 'HS1', reassigned: true });
  });

  it('báo lỗi: năm trùng tên, thiếu học sinh, lớp trùng tên, ra trường sai khối, đưa em đã nghỉ sang, giáo viên khoá', () => {
    const plan = base();
    plan.year.name = '2026-2027';
    plan.students = plan.students.filter((s) => s.studentId !== '104');
    plan.students.push({ studentId: '105', action: 'CLASS', classKey: 'c1', note: null });
    plan.students[1] = { studentId: '102', action: 'GRADUATE', classKey: null, note: null };
    plan.classes = [...plan.classes, { ...plan.classes[1]!, key: 'x1' }];
    plan.assignments.push({ classKey: 'c1', subjectId: 's1', teacherId: 't9', semesterNumber: 1, periodsPerWeek: 2 });
    const text = checkPlan(plan, facts, 0).errors.join(' | ');
    expect(text).toMatch(/Năm học 2026-2027 đã có/);
    expect(text).toMatch(/Chưa xếp HS4/);
    expect(text).toMatch(/Tên lớp 11A1 bị trùng/);
    // Tên lớp dựng từ số khối nên phải bắt đầu bằng đúng số khối; phần sau được có dấu và khoảng trắng.
    const renamed = base();
    renamed.classes = renamed.classes.map((c, i) => (i === 0 ? { ...c, name: 'Chuyên Toán' } : c));
    expect(checkPlan(renamed, facts, 0).errors.join(' ')).toMatch(/phải bắt đầu bằng số khối/);
    expect(text).toMatch(/HS2 không học lớp 12/);
    expect(text).toMatch(/HS5 đã nghỉ học/);
    expect(text).toMatch(/Thầy Z đã bị khoá/);
    expect(text).toMatch(/cả năm và theo học kỳ/);
  });

  it('bước 52: cảnh báo lớp kế tiếp của lớp có chủ nhiệm không hoạt động và lớp chưa có chủ nhiệm; lỗi khi gán người không còn là giáo viên', () => {
    const r = checkPlan(base(), facts, 0);
    expect(r.errors).toEqual([]);
    const warnings = r.warnings.join(' | ');
    expect(warnings).toMatch(/Lớp 12A1: lớp 11A1 năm cũ có chủ nhiệm đã bị khoá \(Thầy B\), nên chưa mang chủ nhiệm sang/);
    expect(warnings).toMatch(/2 lớp chưa có chủ nhiệm \(10A1, 12A1\): không ai nhập được rèn luyện/);
    const plan = base();
    plan.classes = plan.classes.map((c) => (c.key === 'c2' ? { ...c, homeroomTeacherId: 't8' } : c));
    expect(checkPlan(plan, facts, 0).errors.join(' | ')).toMatch(/Lớp 12A1: Cô Y không còn là giáo viên/);
    expect(checkPlan(plan, facts, 0).warnings.join(' | ')).not.toMatch(/lớp 11A1 năm cũ/);
  });

  it('báo lỗi ngày: năm mới phải sau năm cũ, học kỳ trong năm và không chồng nhau', () => {
    const plan = base();
    plan.year.startDate = '2026-09-01';
    plan.year.semesters[1]!.startDate = '2028-01-10';
    const text = checkPlan(plan, facts, 0).errors.join(' | ');
    expect(text).toMatch(/phải bắt đầu sau ngày bắt đầu năm học 2026-2027/);
    expect(text).toMatch(/Học kỳ II phải bắt đầu sau khi học kỳ I kết thúc/);
  });
});

describe('undoBlockers', () => {
  const snap: YearContent = {
    classes: [{ id: '1', name: '11A1', homeroomTeacherId: '7', subjectCombo: null, sessions: 'BOTH' }],
    enrollmentIds: ['10', '11'],
    gradeQuotas: [{ id: '5', periodsPerWeek: 3 }],
    classQuotas: [],
    assignments: [{ id: '9', teacherId: '7', periodsPerWeek: 3, semesterId: null }],
  };
  const facts = (over: Partial<Parameters<typeof undoBlockers>[0]> = {}) => ({
    performedAt: d('2027-08-01'),
    now: new Date(d('2027-08-01').getTime() + 60 * 60 * 1000),
    undone: false,
    toYearIsCurrent: true,
    laterRollover: false,
    items: [...contentItems(snap), ...items('PROMOTED', ['10']), ...items('PLACED', ['11'])],
    current: { ...structuredClone(snap), enrollmentsNotStudying: 0 },
    newData: { 'đợt thi': 0 },
    ...over,
  });

  it('trong 24 giờ, chưa có dữ liệu mới → hoàn tác được (thứ tự dòng và thứ tự khoá không quan trọng)', () => {
    const f = facts();
    f.current.enrollmentIds = ['11', '10'];
    f.current.classes = [{ sessions: 'BOTH', subjectCombo: null, name: '11A1', id: '1', homeroomTeacherId: '7' }];
    expect(undoBlockers(f)).toEqual([]);
  });
  it('quá 24 giờ, năm mới không còn hiện hành, đã hoàn tác', () => {
    expect(undoBlockers(facts({ now: new Date(d('2027-08-02').getTime() + 1) }))).toEqual(['Đã quá 24 giờ kể từ khi chuyển năm học']);
    expect(undoBlockers(facts({ toYearIsCurrent: false }))).toEqual(['Năm học mới không còn là năm hiện hành']);
    expect(undoBlockers(facts({ undone: true }))).toEqual(['Lần chuyển năm học này đã được hoàn tác']);
  });
  it('dữ liệu mới: phân công sửa tay, học sinh thêm, lớp đổi chủ nhiệm, định mức sửa, đợt thi / điều chỉnh / mở lại', () => {
    const f = facts({ newData: { 'đợt thi': 2, 'đề nghị điều chỉnh điểm': 1, 'lần mở lại rèn luyện hoặc điều chỉnh điểm': 1 } });
    f.current.assignments = [{ id: '9', teacherId: '8', periodsPerWeek: 3, semesterId: null }];
    f.current.enrollmentIds = ['10', '11', '12'];
    f.current.classes = [{ ...snap.classes[0]!, homeroomTeacherId: null }];
    f.current.gradeQuotas = [{ id: '5', periodsPerWeek: 4 }];
    expect(undoBlockers(f)).toEqual([
      'Lớp năm mới đã được thêm, xoá hoặc sửa',
      'Đã có học sinh được thêm, bớt hoặc chuyển lớp ở năm mới',
      'Phân công giảng dạy năm mới đã được sửa tay',
      'Định mức tiết năm mới đã được sửa',
      'Năm mới đã có 2 đợt thi',
      'Năm mới đã có 1 đề nghị điều chỉnh điểm',
      'Năm mới đã có 1 lần mở lại rèn luyện hoặc điều chỉnh điểm',
    ]);
  });
  it('số lượng của lần chuyển đếm từ các bản ghi đã tạo; em xếp sau không làm đổi số đã báo', () => {
    const list = [...contentItems(snap), ...items('PROMOTED', ['10']), ...items('PLACED', ['11']), ...items('LEFT', ['3', '4'])];
    expect(summaryOf(list)).toEqual({ promote: 1, repeat: 0, pending: 0, graduate: 0, left: 2, reassigned: 0, classes: 1, gradeQuotas: 1, overrides: 0, assignments: 1 });
  });
  it('học sinh nghỉ học ở năm mới cũng là dữ liệu mới', () => {
    const f = facts();
    f.current.enrollmentsNotStudying = 1;
    expect(undoBlockers(f)).toEqual(['Đã có học sinh nghỉ học ở năm mới']);
  });
});
