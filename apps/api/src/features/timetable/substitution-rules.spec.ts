import type { SubstituteCandidateDto } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { absentAt, applySubstitutions, busyAt, freePeriodsText, pickBalanced, rankCandidates, type DaySub } from './substitution-rules.js';

const cand = (teacherId: string, over: Partial<SubstituteCandidateDto> = {}): SubstituteCandidateDto => ({
  teacherId,
  teacherName: `GV ${teacherId}`,
  departmentName: null,
  sameSubject: false,
  sameDepartment: false,
  monthCount: 0,
  declaredBusy: false,
  ...over,
});

describe('giáo viên nghỉ và bận', () => {
  const absences = [{ teacherId: 'A', fromDate: '2026-11-17', toDate: '2026-11-18', session: 'MORNING' as const }];

  it('nghỉ theo buổi: chỉ buổi sáng trong khoảng ngày', () => {
    expect(absentAt(absences, 'A', '2026-11-17', 'MORNING')).toBe(true);
    expect(absentAt(absences, 'A', '2026-11-17', 'AFTERNOON')).toBe(false);
    expect(absentAt(absences, 'A', '2026-11-19', 'MORNING')).toBe(false);
    expect(absentAt(absences, 'B', '2026-11-17', 'MORNING')).toBe(false);
  });

  it('bận khi có tiết của mình, khi đang dạy thay lớp khác, khi đang nghỉ; rảnh nếu tiết của mình đã có người dạy thay và mình không nghỉ', () => {
    const own = [{ period: 3, classId: 'C1' }];
    expect(busyAt('A', 3, own, [], false)).toBe(true);
    expect(busyAt('A', 2, own, [], false)).toBe(false);
    const replaced = [{ period: 3, classId: 'C1', originalTeacherId: 'A', substituteTeacherId: 'B' }];
    expect(busyAt('A', 3, own, replaced, false)).toBe(false);
    // Đang nghỉ buổi đó thì không bao giờ rảnh, kể cả tiết của mình đã có người dạy thay.
    expect(busyAt('A', 3, own, replaced, true)).toBe(true);
    expect(busyAt('B', 3, [], replaced, false)).toBe(true);
  });
});

describe('chọn người dạy thay', () => {
  it('ưu tiên cùng môn, rồi cùng tổ, rồi ít tiết dạy thay trong tháng', () => {
    const ranked = rankCandidates([
      cand('x', { monthCount: 0 }),
      cand('y', { sameDepartment: true, monthCount: 5 }),
      cand('z', { sameSubject: true, sameDepartment: true, monthCount: 9 }),
      cand('w', { sameDepartment: true, monthCount: 1 }),
    ]);
    expect(ranked.map((c) => c.teacherId)).toEqual(['z', 'w', 'y', 'x']);
  });

  it('chia đều nhiều tiết, không giao một người hai tiết cùng lúc, tránh người đã khai bận nếu còn người khác', () => {
    const both = [cand('p', { sameSubject: true }), cand('q', { sameSubject: true })];
    const picks = pickBalanced([
      { key: '1', date: '2026-11-17', period: 1, candidates: both },
      { key: '2', date: '2026-11-17', period: 2, candidates: both },
      { key: '3', date: '2026-11-18', period: 1, candidates: [cand('p', { declaredBusy: true }), cand('r')] },
      { key: '4', date: '2026-11-18', period: 2, candidates: [] },
    ]);
    expect(picks.get('1')).toBe('p');
    expect(picks.get('2')).toBe('q');
    expect(picks.get('3')).toBe('r');
    expect(picks.get('4')).toBeNull();
  });
});

describe('áp dạy thay lên lịch ngày', () => {
  const slot = (period: number, classId: string, teacherName: string) => ({
    period,
    classId,
    className: classId === 'C1' ? '10A1' : '10A2',
    subjectName: 'Toán',
    teacherName,
    roomName: null,
    fixedName: null,
  });
  const subs: DaySub[] = [
    { period: 3, classId: 'C1', className: '10A1', subjectName: 'Toán', originalTeacherId: 'A', originalTeacherName: 'Cô A', substituteTeacherId: 'B', substituteTeacherName: 'Thầy B', roomName: null },
    { period: 4, classId: 'C1', className: '10A1', subjectName: 'Toán', originalTeacherId: 'A', originalTeacherName: 'Cô A', substituteTeacherId: null, substituteTeacherName: null, roomName: null },
  ];

  it('lịch lớp: tên người dạy thay; tiết trống là lớp tự học', () => {
    const out = applySubstitutions([slot(3, 'C1', 'Cô A'), slot(4, 'C1', 'Cô A'), slot(5, 'C1', 'Cô A')], subs, { kind: 'class', classId: 'C1' });
    expect(out[0]).toMatchObject({ period: 3, teacherName: 'Thầy B', substitution: { kind: 'SUBSTITUTE', otherTeacherName: 'Cô A' } });
    expect(out[1]).toMatchObject({ period: 4, teacherName: null, substitution: { kind: 'FREE' } });
    expect(out[2]).toEqual({ period: 5, className: '10A1', subjectName: 'Toán', teacherName: 'Cô A', roomName: null, fixedName: null });
  });

  it('lịch giáo viên gốc: tiết bị gạch ngang kèm người dạy thay; lịch người dạy thay: thêm tiết dạy thay', () => {
    const a = applySubstitutions([slot(3, 'C1', 'Cô A'), slot(4, 'C1', 'Cô A')], subs, { kind: 'teacher', teacherId: 'A' });
    expect(a.map((s) => s.substitution)).toEqual([
      { kind: 'REPLACED', otherTeacherName: 'Thầy B' },
      { kind: 'REPLACED', otherTeacherName: null },
    ]);
    const b = applySubstitutions([slot(1, 'C2', 'Thầy B')], subs, { kind: 'teacher', teacherId: 'B' });
    expect(b.map((s) => [s.period, s.className, s.substitution?.kind])).toEqual([
      [1, '10A2', undefined],
      [3, '10A1', 'SUBSTITUTE'],
    ]);
  });

  it('tin tiết trống gom các tiết của ngày', () => {
    expect(freePeriodsText('10A1', '18/11/2026', [{ period: 4, subjectName: 'Lí' }, { period: 2, subjectName: 'Toán' }])).toBe(
      'Ngày 18/11/2026, lớp 10A1 tự học tiết 2 (Toán), tiết 4 (Lí) vì giáo viên vắng. Các em giữ trật tự, ôn bài theo hướng dẫn của lớp.',
    );
  });
});
