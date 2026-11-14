import { describe, expect, it } from 'vitest';
import { hardViolations, solve, type SolverInput } from './timetable-solver.js';

const WEIGHTS = { gaps: 3, maxPerDay: 5, sameDay: 3, double: 3, balance: 1 };

// Khung nhỏ: 3 ngày × 4 tiết sáng + 2 tiết chiều.
function base(over: Partial<SolverInput> = {}): SolverInput {
  return {
    days: [1, 2, 3],
    periods: [
      { no: 1, session: 'MORNING' },
      { no: 2, session: 'MORNING' },
      { no: 3, session: 'MORNING' },
      { no: 4, session: 'MORNING' },
      { no: 5, session: 'AFTERNOON' },
      { no: 6, session: 'AFTERNOON' },
    ],
    classes: [
      { id: 'A', name: '10A1', sessions: 'MORNING', blocked: [{ day: 1, period: 1 }] },
      { id: 'B', name: '10A2', sessions: 'MORNING', blocked: [{ day: 1, period: 1 }] },
    ],
    teachers: [
      { id: 'T1', name: 'Nguyễn Văn Toán', blocked: [], unavailable: [] },
      { id: 'T2', name: 'Trần Thị Văn', blocked: [], unavailable: [] },
      { id: 'T3', name: 'Lê Tin', blocked: [], unavailable: [] },
    ],
    rooms: [{ id: 'R1', name: 'Phòng Tin 1', kind: 'Tin học' }],
    lessons: [
      { assignmentId: 'a1', classId: 'A', teacherId: 'T1', subjectName: 'Toán', periodsPerWeek: 4, roomKind: null, prefersDouble: false },
      { assignmentId: 'a2', classId: 'A', teacherId: 'T2', subjectName: 'Ngữ văn', periodsPerWeek: 3, roomKind: null, prefersDouble: false },
      { assignmentId: 'a3', classId: 'A', teacherId: 'T3', subjectName: 'Tin học', periodsPerWeek: 2, roomKind: 'Tin học', prefersDouble: false },
      { assignmentId: 'b1', classId: 'B', teacherId: 'T1', subjectName: 'Toán', periodsPerWeek: 4, roomKind: null, prefersDouble: false },
      { assignmentId: 'b2', classId: 'B', teacherId: 'T2', subjectName: 'Ngữ văn', periodsPerWeek: 3, roomKind: null, prefersDouble: false },
      { assignmentId: 'b3', classId: 'B', teacherId: 'T3', subjectName: 'Tin học', periodsPerWeek: 2, roomKind: 'Tin học', prefersDouble: false },
    ],
    locked: [],
    weights: WEIGHTS,
    maxSameSubjectPerDay: 2,
    seed: 7,
    timeLimitMs: 2000,
    ...over,
  };
}

const countOf = (r: ReturnType<typeof solve>, id: string) => r.placements.filter((p) => p.assignmentId === id).length;

describe('gợi ý xếp thời khoá biểu', () => {
  it('bộ có lời giải: xếp đủ mọi tiết, thoả mọi ràng buộc cứng (buổi học, tiết cố định, trùng, phòng bộ môn)', () => {
    const input = base();
    const r = solve(input);
    expect(r.unplaced).toEqual([]);
    expect(r.placedPeriods).toBe(r.totalPeriods);
    expect(r.totalPeriods).toBe(18);
    expect(hardViolations(input, r.placements)).toEqual([]);
    // Không ô nào ở buổi chiều hay tiết Chào cờ (thứ Hai tiết 1).
    expect(r.placements.every((p) => p.period <= 4 && !(p.day === 1 && p.period === 1))).toBe(true);
    // Tin học luôn có phòng Tin, hai lớp không dùng phòng cùng lúc.
    expect(r.placements.filter((p) => p.assignmentId.endsWith('3')).every((p) => p.roomId === 'R1')).toBe(true);
  });

  it('cùng dữ liệu và hạt giống cho cùng kết quả; hạt giống khác có thể cho phương án khác', () => {
    const a = solve(base());
    const b = solve(base());
    expect(b.placements).toEqual(a.placements);
    const others = [11, 23, 99].map((seed) => JSON.stringify(solve(base({ seed })).placements));
    expect(others.some((o) => o !== JSON.stringify(a.placements))).toBe(true);
  });

  it('bộ vô nghiệm vì tiết bận: báo đúng lý do, không treo', () => {
    // Thầy Toán khai bận 8 tiết của 11 ô buổi sáng, còn 3 ô cho 8 tiết.
    const unavailable = [1, 2, 3].flatMap((day) => [1, 2, 3].map((period) => ({ day, period }))).filter((c) => !(c.day === 1 && c.period === 1));
    const input = base({ teachers: base().teachers.map((t) => (t.id === 'T1' ? { ...t, unavailable } : t)) });
    const t0 = Date.now();
    const r = solve(input);
    expect(Date.now() - t0).toBeLessThan(5000);
    const toan = r.unplaced.filter((u) => u.subjectName === 'Toán');
    expect(toan.length).toBeGreaterThan(0);
    expect(toan[0].reasons[0]).toBe('Nguyễn Văn Toán đã khai bận 8 tiết, chỉ còn 3 ô trống cho 8 tiết cần dạy');
    expect(hardViolations(input, r.placements)).toEqual([]);
  });

  it('lớp thiếu ô học và môn cần phòng mà trường chưa có phòng: lý do rõ ràng', () => {
    const r = solve(
      base({
        lessons: [
          { assignmentId: 'a1', classId: 'A', teacherId: 'T1', subjectName: 'Toán', periodsPerWeek: 10, roomKind: null, prefersDouble: false },
          { assignmentId: 'a2', classId: 'A', teacherId: 'T2', subjectName: 'Ngữ văn', periodsPerWeek: 3, roomKind: null, prefersDouble: false },
          { assignmentId: 'b1', classId: 'B', teacherId: 'T3', subjectName: 'Thể dục', periodsPerWeek: 2, roomKind: 'Thể chất', prefersDouble: false },
        ],
      }),
    );
    const reasons = r.unplaced.flatMap((u) => u.reasons).join('\n');
    expect(reasons).toContain('Lớp 10A1 cần 13 tiết nhưng chỉ có 11 ô học');
    expect(reasons).toContain('Môn Thể dục cần phòng loại "Thể chất" nhưng trường chưa có phòng loại này');
  });

  it('ô đã khoá giữ nguyên, phần còn lại được xếp quanh nó', () => {
    const locked = [
      { assignmentId: 'a1', day: 2, period: 2, roomId: null },
      { assignmentId: 'a3', day: 3, period: 4, roomId: 'R1' },
    ];
    const input = base({ locked });
    const r = solve(input);
    for (const l of locked) expect(r.placements).toContainEqual({ ...l, locked: true });
    expect(countOf(r, 'a1')).toBe(4);
    expect(r.unplaced).toEqual([]);
    expect(hardViolations(input, r.placements)).toEqual([]);
  });

  it('tiết đôi: môn ưu tiên tiết đôi được xếp hai tiết liền nhau cùng buổi', () => {
    const lessons = base().lessons.map((l) => (l.assignmentId === 'a2' ? { ...l, subjectName: 'Thể dục', periodsPerWeek: 2, prefersDouble: true } : l));
    const r = solve(base({ lessons }));
    const td = r.placements.filter((p) => p.assignmentId === 'a2').sort((x, y) => x.period - y.period);
    expect(td).toHaveLength(2);
    expect(td[0].day).toBe(td[1].day);
    expect(td[1].period - td[0].period).toBe(1);
    expect(r.penaltyParts.double).toBe(0);
  });

  it('trọng số đổi thì kết quả đổi đúng hướng: tăng phạt "cùng ngày" thì môn 2 tiết/tuần tách ngày', () => {
    const one = (sameDay: number) =>
      solve(
        base({
          weights: { gaps: 0, maxPerDay: 0, sameDay, double: 0, balance: 0 },
          classes: [{ id: 'A', name: '10A1', sessions: 'MORNING', blocked: [] }],
          lessons: [
            { assignmentId: 'x', classId: 'A', teacherId: 'T1', subjectName: 'Lịch sử', periodsPerWeek: 2, roomKind: null, prefersDouble: false },
            { assignmentId: 'y', classId: 'A', teacherId: 'T2', subjectName: 'Địa lí', periodsPerWeek: 2, roomKind: null, prefersDouble: false },
          ],
        }),
      );
    const r = one(10);
    expect(r.penaltyParts.sameDay).toBe(0);
    const days = (id: string) => new Set(r.placements.filter((p) => p.assignmentId === id).map((p) => p.day)).size;
    expect(days('x')).toBe(2);
    expect(days('y')).toBe(2);

    // Tiết trống của giáo viên: trọng số cao → không còn tiết trống xen kẽ.
    const gaps = solve(base({ weights: { gaps: 10, maxPerDay: 1, sameDay: 0, double: 0, balance: 0 } }));
    expect(gaps.penaltyParts.gaps).toBe(0);
  });

  it('hết thời gian giới hạn vẫn trả kết quả hợp lệ (không treo)', () => {
    let t = 0;
    const r = solve(base(), { now: () => (t += 1000) });
    expect(['time', 'done']).toContain(r.stoppedBy);
    expect(hardViolations(base(), r.placements)).toEqual([]);
  });
});
