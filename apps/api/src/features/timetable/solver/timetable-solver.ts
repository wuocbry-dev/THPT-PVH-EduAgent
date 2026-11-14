// Bước 40 – bộ gợi ý xếp thời khoá biểu (thay bước 25). HÀM THUẦN, một tệp, không import gì lúc chạy (chỉ kiểu) để chạy
// được trong worker_threads (cả bản build .js lẫn mã nguồn .ts khi test – Node 24 tự bỏ kiểu). Không chạm CSDL.
//
// Cách làm (giải thích được cho BGH):
//   1. Tách mỗi phân công thành các tiết cần xếp; môn ưu tiên tiết đôi được ghép thành khối 2 tiết liền nhau nếu đủ tiết.
//   2. Ô hợp lệ của từng tiết chỉ gồm các ô thoả MỌI ràng buộc cứng: khung tiết, buổi học của lớp, tiết cố định (Chào cờ,
//      Sinh hoạt lớp – kể cả giáo viên chủ nhiệm), tiết giáo viên đã khai bận, không trùng giáo viên/lớp/phòng, phòng bộ
//      môn cùng loại còn trống. Ô đã khoá giữ nguyên.
//   3. Xếp tham lam: tiết khó (ít ô hợp lệ, giáo viên nhiều tiết) trước, mỗi tiết vào ô có điểm phạt mềm thấp nhất; hết ô thì
//      thử đẩy một tiết chưa khoá sang chỗ khác để lấy ô.
//   4. Tìm kiếm cục bộ (simulated annealing) đổi/dời tiết để giảm điểm phạt mềm tới khi hết thời gian; có hạt giống cố định
//      nên cùng dữ liệu + cùng hạt giống cho cùng kết quả.
//   5. Tiết không xếp được kèm lý do đọc được: thiếu ô của giáo viên (kể cả do khai bận), của lớp, của phòng, hoặc không còn
//      ô chung sau khi xếp các tiết khác.

export type Session = 'MORNING' | 'AFTERNOON';

export interface SolverCell {
  day: number;
  period: number;
}

export interface SolverWeights {
  gaps: number; // tiết trống xen kẽ của giáo viên
  maxPerDay: number; // quá N tiết một môn trong một ngày
  sameDay: number; // môn 2 tiết/tuần bị xếp cùng ngày
  double: number; // môn ưu tiên tiết đôi mà không được xếp đôi
  balance: number; // số tiết lệch nhiều giữa các ngày của lớp
}

export interface SolverInput {
  days: number[];
  periods: { no: number; session: Session }[];
  classes: { id: string; name: string; sessions: Session | 'BOTH'; blocked: SolverCell[] }[];
  teachers: { id: string; name: string; blocked: SolverCell[]; unavailable: SolverCell[] }[];
  rooms: { id: string; name: string; kind: string }[];
  lessons: {
    assignmentId: string;
    classId: string;
    teacherId: string;
    subjectName: string;
    periodsPerWeek: number;
    roomKind: string | null;
    prefersDouble: boolean;
  }[];
  // Ô BGH đã khoá (giữ nguyên, không dời).
  locked: { assignmentId: string; day: number; period: number; roomId: string | null }[];
  weights: SolverWeights;
  maxSameSubjectPerDay: number; // N của ràng buộc "không quá N tiết một môn trong một ngày"
  seed: number;
  timeLimitMs: number;
}

export interface SolverPlacement {
  assignmentId: string;
  day: number;
  period: number;
  roomId: string | null;
  locked: boolean;
}

export interface SolverUnplaced {
  assignmentId: string;
  classId: string;
  className: string;
  subjectName: string;
  teacherName: string;
  missing: number;
  reasons: string[];
}

export interface SolverResult {
  placements: SolverPlacement[];
  unplaced: SolverUnplaced[];
  totalPeriods: number;
  placedPeriods: number;
  penalty: number;
  penaltyParts: Record<keyof SolverWeights, number>;
  iterations: number;
  warnings: string[];
  stoppedBy: 'done' | 'time';
}

export interface SolverHooks {
  onProgress?: (percent: number, placed: number, total: number) => void;
  now?: () => number;
}

// ───────────── Số ngẫu nhiên có hạt giống (mulberry32) ─────────────

function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Số tiết trống xen kẽ trong ngày (giống countGaps ở timetable-rules.ts).
export function gapsOf(periods: readonly number[]): number {
  if (periods.length < 2) return 0;
  let min = Infinity;
  let max = -Infinity;
  for (const p of periods) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return max - min + 1 - periods.length;
}

interface Unit {
  lesson: number; // chỉ số trong input.lessons
  size: 1 | 2;
}

interface Placed {
  cell: number; // ô bắt đầu
  rooms: (string | null)[]; // phòng cho từng tiết của khối
}

export function solve(input: SolverInput, hooks: SolverHooks = {}): SolverResult {
  const now = hooks.now ?? (() => Date.now());
  const started = now();
  const deadline = started + Math.max(0, input.timeLimitMs);
  const random = rng(input.seed);
  const warnings: string[] = [];

  const D = input.days.length;
  const P = input.periods.length;
  const N = D * P;
  const dayIdx = new Map(input.days.map((d, i) => [d, i]));
  const periodIdx = new Map(input.periods.map((p, i) => [p.no, i]));
  const cellOf = (day: number, period: number): number | null => {
    const di = dayIdx.get(day);
    const pi = periodIdx.get(period);
    return di === undefined || pi === undefined ? null : di * P + pi;
  };
  const dayOfCell = (c: number) => Math.floor(c / P);
  const periodOfCell = (c: number) => c % P;
  const sessionOf = (c: number) => input.periods[periodOfCell(c)]!.session;

  const classIndex = new Map(input.classes.map((c, i) => [c.id, i]));
  const teacherIndex = new Map(input.teachers.map((t, i) => [t.id, i]));

  // Ô lớp được học / giáo viên được dạy (ràng buộc cứng cố định).
  const classAllowed = input.classes.map((c) => {
    const ok = Array.from({ length: N }, (): boolean => true);
    for (let i = 0; i < N; i++) if (c.sessions !== 'BOTH' && sessionOf(i) !== c.sessions) ok[i] = false;
    for (const b of c.blocked) {
      const i = cellOf(b.day, b.period);
      if (i !== null) ok[i] = false;
    }
    return ok;
  });
  const teacherAllowed = input.teachers.map((t) => {
    const ok = Array.from({ length: N }, (): boolean => true);
    for (const b of [...t.blocked, ...t.unavailable]) {
      const i = cellOf(b.day, b.period);
      if (i !== null) ok[i] = false;
    }
    return ok;
  });
  const teacherUnavailableCount = input.teachers.map((t) => new Set(t.unavailable.map((u) => cellOf(u.day, u.period)).filter((x) => x !== null)).size);

  // Bận hiện tại: lớp / giáo viên / phòng × ô → chỉ số tiết (lesson) đang dùng, -1 = trống.
  const classBusy = input.classes.map(() => Array.from({ length: N }, (): number => -1));
  const teacherBusy = input.teachers.map(() => Array.from({ length: N }, (): number => -1));
  const roomBusy = new Map(input.rooms.map((r) => [r.id, Array.from({ length: N }, (): number => -1)]));
  const roomsOfKind = new Map<string, string[]>();
  for (const r of input.rooms) roomsOfKind.set(r.kind, [...(roomsOfKind.get(r.kind) ?? []), r.id]);

  const lessons = input.lessons.map((l) => ({
    ...l,
    ci: classIndex.get(l.classId) ?? -1,
    ti: teacherIndex.get(l.teacherId) ?? -1,
  }));
  const lessonIndex = new Map(lessons.map((l, i) => [l.assignmentId, i]));
  // Tiết đã xếp của từng phân công: ô → phòng (để tính phạt mềm).
  const lessonCells = lessons.map(() => new Map<number, string | null>());

  const placements: SolverPlacement[] = [];
  const lockedCount = lessons.map(() => 0);

  // ───────────── Ô đã khoá ─────────────
  for (const lk of input.locked) {
    const li = lessonIndex.get(lk.assignmentId);
    const cell = cellOf(lk.day, lk.period);
    if (li === undefined || cell === null) {
      warnings.push('Bỏ qua một ô đã khoá không thuộc phân công hoặc khung tiết của học kỳ này');
      continue;
    }
    const l = lessons[li]!;
    if (l.ci < 0 || l.ti < 0) continue;
    if (lockedCount[li]! >= l.periodsPerWeek) {
      warnings.push(`Ô khoá thừa của ${l.subjectName} (${input.classes[l.ci]!.name}) bị bỏ qua: phân công chỉ có ${l.periodsPerWeek} tiết/tuần`);
      continue;
    }
    if (classBusy[l.ci]![cell] !== -1 || teacherBusy[l.ti]![cell] !== -1 || (lk.roomId && roomBusy.get(lk.roomId)?.[cell] !== -1)) {
      warnings.push(`Ô khoá ${l.subjectName} (${input.classes[l.ci]!.name}) trùng với ô khoá khác nên bị bỏ qua`);
      continue;
    }
    classBusy[l.ci]![cell] = li;
    teacherBusy[l.ti]![cell] = li;
    if (lk.roomId) roomBusy.get(lk.roomId)![cell] = li;
    lessonCells[li]!.set(cell, lk.roomId);
    lockedCount[li]!++;
    placements.push({ assignmentId: lk.assignmentId, day: lk.day, period: lk.period, roomId: lk.roomId, locked: true });
  }

  // ───────────── Tách tiết cần xếp ─────────────
  const units: Unit[] = [];
  let totalPeriods = 0;
  for (const [li, l] of lessons.entries()) {
    totalPeriods += l.periodsPerWeek;
    if (l.ci < 0 || l.ti < 0) continue;
    let remaining = l.periodsPerWeek - lockedCount[li]!;
    if (l.prefersDouble) {
      while (remaining >= 2) {
        units.push({ lesson: li, size: 2 });
        remaining -= 2;
      }
    }
    for (; remaining > 0; remaining--) units.push({ lesson: li, size: 1 });
  }

  // Ô của khối (1 hoặc 2 tiết liền trong cùng buổi, cùng ngày).
  const blockCells = (start: number, size: 1 | 2): number[] | null => {
    if (size === 1) return [start];
    const next = start + 1;
    if (periodOfCell(start) + 1 >= P || dayOfCell(next) !== dayOfCell(start)) return null;
    if (sessionOf(next) !== sessionOf(start)) return null;
    if (input.periods[periodOfCell(next)]!.no !== input.periods[periodOfCell(start)]!.no + 1) return null;
    return [start, next];
  };

  // Ràng buộc cứng: khối của tiết `li` đặt được ở `start` không (bỏ qua chính khối đang dời: `self`)? Trả phòng chọn được.
  const fits = (li: number, start: number, size: 1 | 2, self: Placed | null): (string | null)[] | null => {
    const l = lessons[li]!;
    const cells = blockCells(start, size);
    if (!cells) return null;
    const own = new Set(self ? blockCells(self.cell, size) ?? [] : []);
    const rooms: (string | null)[] = [];
    for (const c of cells) {
      if (!classAllowed[l.ci]![c] || !teacherAllowed[l.ti]![c]) return null;
      if (classBusy[l.ci]![c] !== -1 && !own.has(c)) return null;
      if (teacherBusy[l.ti]![c] !== -1 && !own.has(c)) return null;
      if (l.roomKind) {
        const ownRoom = self ? self.rooms[cells.indexOf(c)] : null;
        const pool = roomsOfKind.get(l.roomKind) ?? [];
        const free = pool.find((r) => roomBusy.get(r)![c] === -1 || (own.has(c) && r === ownRoom));
        if (!free) return null;
        rooms.push(free);
      } else {
        rooms.push(null);
      }
    }
    return rooms;
  };

  const occupy = (li: number, p: Placed, size: 1 | 2, on: boolean) => {
    const l = lessons[li]!;
    const cells = blockCells(p.cell, size)!;
    cells.forEach((c, i) => {
      classBusy[l.ci]![c] = on ? li : -1;
      teacherBusy[l.ti]![c] = on ? li : -1;
      const r = p.rooms[i];
      if (r) roomBusy.get(r)![c] = on ? li : -1;
      if (on) lessonCells[li]!.set(c, r ?? null);
      else lessonCells[li]!.delete(c);
    });
  };

  // ───────────── Điểm phạt mềm ─────────────
  // Tính theo (giáo viên, ngày) và (lớp, ngày) để chỉ tính lại phần bị ảnh hưởng khi dời một khối.
  const w = input.weights;
  const teacherDayPenalty = (ti: number, di: number): number => {
    if (!w.gaps) return 0;
    const ps: number[] = [];
    for (let pi = 0; pi < P; pi++) if (teacherBusy[ti]![di * P + pi] !== -1) ps.push(input.periods[pi]!.no);
    return w.gaps * gapsOf(ps);
  };
  const classDayParts = (ci: number, di: number) => {
    const per = new Map<number, number[]>();
    let count = 0;
    for (let pi = 0; pi < P; pi++) {
      const li = classBusy[ci]![di * P + pi];
      if (li === undefined || li < 0) continue;
      count++;
      per.set(li, [...(per.get(li) ?? []), input.periods[pi]!.no]);
    }
    let maxPerDay = 0;
    let sameDay = 0;
    let double = 0;
    for (const [li, ps] of per) {
      const l = lessons[li]!;
      if (ps.length > input.maxSameSubjectPerDay) maxPerDay += ps.length - input.maxSameSubjectPerDay;
      if (l.periodsPerWeek === 2 && !l.prefersDouble && ps.length >= 2) sameDay += 1;
      if (l.prefersDouble) {
        const sorted = [...ps].sort((a, b) => a - b);
        let paired = 0;
        for (let i = 0; i + 1 < sorted.length; i++) {
          if (sorted[i + 1] === sorted[i]! + 1) {
            paired += 2;
            i++;
          }
        }
        double += sorted.length - paired;
      }
    }
    return { maxPerDay, sameDay, double, count };
  };
  const classPenalty = (ci: number): { total: number; parts: Omit<Record<keyof SolverWeights, number>, 'gaps'> } => {
    const parts = { maxPerDay: 0, sameDay: 0, double: 0, balance: 0 };
    const counts: number[] = [];
    for (let di = 0; di < D; di++) {
      const p = classDayParts(ci, di);
      parts.maxPerDay += p.maxPerDay;
      parts.sameDay += p.sameDay;
      parts.double += p.double;
      counts.push(p.count);
    }
    const avg = counts.reduce((a, b) => a + b, 0) / Math.max(1, counts.length);
    parts.balance = counts.reduce((sum, c) => sum + Math.abs(c - avg), 0);
    return {
      total: w.maxPerDay * parts.maxPerDay + w.sameDay * parts.sameDay + w.double * parts.double + w.balance * parts.balance,
      parts,
    };
  };

  // Phạt của các phần bị ảnh hưởng khi khối của `li` ở các ngày `days`.
  const localPenalty = (li: number, days: Set<number>) => {
    const l = lessons[li]!;
    let sum = classPenalty(l.ci).total;
    for (const di of days) sum += teacherDayPenalty(l.ti, di);
    return sum;
  };

  // ───────────── Xếp tham lam ─────────────
  const domainSize = (u: Unit) => {
    let n = 0;
    for (let c = 0; c < N; c++) if (fits(u.lesson, c, u.size, null)) n++;
    return n;
  };
  const teacherLoad = new Map<number, number>();
  for (const l of lessons) teacherLoad.set(l.ti, (teacherLoad.get(l.ti) ?? 0) + l.periodsPerWeek);
  const order = units
    .map((u, i) => ({ u, i, d: domainSize(u), load: teacherLoad.get(lessons[u.lesson]!.ti) ?? 0, tie: random() }))
    .sort((a, b) => b.u.size - a.u.size || a.d - b.d || b.load - a.load || a.tie - b.tie);

  const placed = Array.from({ length: units.length }, (): Placed | null => null);

  const bestCellFor = (ui: number): { cell: number; rooms: (string | null)[] } | null => {
    const u = units[ui]!;
    let best: { cell: number; rooms: (string | null)[]; score: number } | null = null;
    for (let c = 0; c < N; c++) {
      const rooms = fits(u.lesson, c, u.size, null);
      if (!rooms) continue;
      const p: Placed = { cell: c, rooms };
      occupy(u.lesson, p, u.size, true);
      const score = localPenalty(u.lesson, new Set([dayOfCell(c)])) + random() * 0.01;
      occupy(u.lesson, p, u.size, false);
      if (!best || score < best.score) best = { cell: c, rooms, score };
    }
    return best;
  };

  let iterations = 0;
  const total = units.length;
  let placedUnits = 0;
  let lastReport = 0;
  const report = (phase: number) => {
    const t = now();
    if (!hooks.onProgress || t - lastReport < 200) return;
    lastReport = t;
    const placedPeriods = placements.length + placed.reduce((s, p, i) => s + (p ? units[i]!.size : 0), 0);
    hooks.onProgress(Math.min(99, Math.round(phase)), placedPeriods, totalPeriods);
  };

  for (const { i } of order) {
    if (now() > deadline) break;
    let best = bestCellFor(i);
    if (!best) best = tryEject(i);
    if (best) {
      placed[i] = { cell: best.cell, rooms: best.rooms };
      occupy(units[i]!.lesson, placed[i]!, units[i]!.size, true);
      placedUnits++;
    }
    iterations++;
    report((placedUnits / Math.max(1, total)) * 40);
  }

  // Đẩy một khối chưa khoá (cùng lớp hoặc cùng giáo viên) sang ô khác để lấy chỗ cho khối `ui`.
  function tryEject(ui: number): { cell: number; rooms: (string | null)[] } | null {
    const u = units[ui]!;
    const l = lessons[u.lesson]!;
    const candidates: number[] = [];
    for (let c = 0; c < N; c++) {
      const cells = blockCells(c, u.size);
      if (!cells || !cells.every((x) => classAllowed[l.ci]![x] && teacherAllowed[l.ti]![x])) continue;
      candidates.push(c);
    }
    for (let k = candidates.length - 1; k > 0; k--) {
      const j = Math.floor(random() * (k + 1));
      [candidates[k], candidates[j]] = [candidates[j]!, candidates[k]!];
    }
    for (const c of candidates.slice(0, 40)) {
      const cells = blockCells(c, u.size)!;
      // Các khối đang chặn ô này (theo lớp hoặc giáo viên), chỉ khối chưa khoá.
      const blockers = new Set<number>();
      let lockedBlock = false;
      for (const x of cells) {
        for (const owner of [classBusy[l.ci]![x], teacherBusy[l.ti]![x]]) {
          if (owner === undefined || owner < 0) continue;
          const bi = placed.findIndex((p, idx) => p && units[idx]!.lesson === owner && (blockCells(p.cell, units[idx]!.size) ?? []).includes(x));
          if (bi < 0) lockedBlock = true;
          else blockers.add(bi);
        }
      }
      if (lockedBlock || blockers.size !== 1) continue;
      const [bi] = [...blockers];
      const old = placed[bi!]!;
      occupy(units[bi!]!.lesson, old, units[bi!]!.size, false);
      placed[bi!] = null;
      const rooms = fits(u.lesson, c, u.size, null);
      if (rooms) {
        const mine: Placed = { cell: c, rooms };
        occupy(u.lesson, mine, u.size, true);
        const moved = bestCellFor(bi!);
        occupy(u.lesson, mine, u.size, false);
        if (moved) {
          placed[bi!] = moved;
          occupy(units[bi!]!.lesson, moved, units[bi!]!.size, true);
          return { cell: c, rooms };
        }
      }
      placed[bi!] = old;
      occupy(units[bi!]!.lesson, old, units[bi!]!.size, true);
    }
    return null;
  }

  // ───────────── Sửa xung đột (min-conflicts có tabu) ─────────────
  // Tiết chưa xếp được đặt vào ô ít xung đột nhất (chỉ xét ô lớp học được và giáo viên rảnh theo ràng buộc cứng cố định),
  // đẩy các tiết chưa khoá đang chiếm ô đó ra rồi xếp lại chúng; tiết vừa dời bị "tabu" vài vòng để không đẩy qua lại.
  // Giữ trạng thái tốt nhất (ít tiết chưa xếp nhất) và khôi phục nó ở cuối.
  const classUnit: number[][] = input.classes.map((_, ci) => classBusy[ci]!.map((v) => (v === -1 ? -1 : -2)));
  const teacherUnit: number[][] = input.teachers.map((_, ti) => teacherBusy[ti]!.map((v) => (v === -1 ? -1 : -2)));
  const roomUnit = new Map<string, number[]>([...roomBusy].map(([r, arr]) => [r, arr.map((v) => (v === -1 ? -1 : -2))]));
  const setUnit = (ui: number, p: Placed, v: number) => {
    const u = units[ui]!;
    const l = lessons[u.lesson]!;
    (blockCells(p.cell, u.size) ?? []).forEach((c, k) => {
      classUnit[l.ci]![c] = v;
      teacherUnit[l.ti]![c] = v;
      const r = p.rooms[k];
      if (r) roomUnit.get(r)![c] = v;
    });
  };
  for (const [ui, p] of placed.entries()) if (p) setUnit(ui, p, ui);
  const put = (ui: number, p: Placed) => {
    placed[ui] = p;
    occupy(units[ui]!.lesson, p, units[ui]!.size, true);
    setUnit(ui, p, ui);
  };
  const take = (ui: number) => {
    const p = placed[ui]!;
    occupy(units[ui]!.lesson, p, units[ui]!.size, false);
    setUnit(ui, p, -1);
    placed[ui] = null;
  };
  const unplacedUnits = () => placed.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
  const lastMoved = Array.from({ length: units.length }, (): number => -1e9);
  const copyPlaced = () => placed.map((p) => (p ? { cell: p.cell, rooms: [...p.rooms] } : null));
  let bestPlaced = copyPlaced();
  let bestCount = unplacedUnits().length;
  const repairDeadline = started + (deadline - started) * 0.8;
  const impossible = new Set<number>();
  let repairIter = 0;
  while (true) {
    const todo = unplacedUnits();
    if (todo.length < bestCount) {
      bestCount = todo.length;
      bestPlaced = copyPlaced();
    }
    if (todo.every((ui) => impossible.has(ui)) || now() > repairDeadline || repairIter > 2_000_000) break;
    repairIter++;
    iterations++;
    const open = todo.filter((ui) => !impossible.has(ui));
    const ui = open[Math.floor(random() * open.length)]!;
    const u = units[ui]!;
    const l = lessons[u.lesson]!;
    const direct = bestCellFor(ui);
    if (direct) {
      put(ui, direct);
      lastMoved[ui] = repairIter;
      continue;
    }
    let choice: { cell: number; kick: Set<number>; rooms: (string | null)[]; cost: number } | null = null;
    const options: { cell: number; kick: Set<number>; rooms: (string | null)[]; cost: number }[] = [];
    for (let c = 0; c < N; c++) {
      const cells = blockCells(c, u.size);
      if (!cells || !cells.every((x) => classAllowed[l.ci]![x] && teacherAllowed[l.ti]![x])) continue;
      const kick = new Set<number>();
      const rooms: (string | null)[] = [];
      let bad = false;
      for (const x of cells) {
        for (const owner of [classUnit[l.ci]![x]!, teacherUnit[l.ti]![x]!]) {
          if (owner === -2) bad = true;
          else if (owner >= 0) kick.add(owner);
        }
        if (l.roomKind) {
          const pool = roomsOfKind.get(l.roomKind) ?? [];
          const occupant = (r: string) => roomUnit.get(r)![x]!;
          const room = pool.find((r) => occupant(r) === -1 || kick.has(occupant(r))) ?? pool.find((r) => occupant(r) >= 0);
          if (!room) bad = true;
          else {
            if (occupant(room) >= 0) kick.add(occupant(room));
            rooms.push(room);
          }
        } else {
          rooms.push(null);
        }
      }
      if (bad || kick.has(ui)) continue;
      let cost = random() * 0.5;
      for (const k of kick) cost += 1 + (repairIter - lastMoved[k]! < 8 ? 3 : 0);
      options.push({ cell: c, kick, rooms, cost });
      if (!choice || cost < choice.cost) choice = { cell: c, kick, rooms, cost };
    }
    // Bước đi ngẫu nhiên (20%): chọn một ô bất kỳ để thoát cực tiểu cục bộ.
    if (options.length > 1 && random() < 0.2) choice = options[Math.floor(random() * options.length)]!;
    if (!choice) {
      impossible.add(ui);
      continue;
    }
    for (const k of choice.kick) take(k);
    put(ui, { cell: choice.cell, rooms: choice.rooms });
    lastMoved[ui] = repairIter;
    for (const k of choice.kick) {
      const again = bestCellFor(k);
      if (again) {
        put(k, again);
        lastMoved[k] = repairIter;
      }
    }
    report(40 + Math.min(1, (now() - started) / Math.max(1, repairDeadline - started)) * 30);
  }
  if (unplacedUnits().length > bestCount) {
    for (let ui = 0; ui < units.length; ui++) if (placed[ui]) take(ui);
    for (const [ui, p] of bestPlaced.entries()) if (p) put(ui, p);
  }

  // ───────────── Tìm kiếm cục bộ ─────────────
  const movable = () => placed.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
  let pool = movable();
  const sweepEnd = started + (deadline - started);
  let temperature = 2;
  let stoppedBy: 'done' | 'time' = 'done';
  const maxIterations = 20000 + units.length * 400;
  let localIter = 0;
  while (pool.length > 0 && localIter < maxIterations) {
    if (now() > deadline) {
      stoppedBy = 'time';
      break;
    }
    localIter++;
    iterations++;
    // Thỉnh thoảng thử lại các khối chưa xếp.
    if (localIter % 500 === 0) {
      for (let ui = 0; ui < units.length; ui++) {
        if (placed[ui]) continue;
        const best = bestCellFor(ui) ?? tryEject(ui);
        if (best) {
          placed[ui] = best;
          occupy(units[ui]!.lesson, best, units[ui]!.size, true);
        }
      }
      pool = movable();
    }
    const ui = pool[Math.floor(random() * pool.length)]!;
    const u = units[ui]!;
    const cur = placed[ui]!;
    const target = Math.floor(random() * N);
    if (target === cur.cell) continue;
    const days = new Set([dayOfCell(cur.cell), dayOfCell(target)]);
    const before = localPenalty(u.lesson, days);
    occupy(u.lesson, cur, u.size, false);
    const rooms = fits(u.lesson, target, u.size, null);
    if (!rooms) {
      occupy(u.lesson, cur, u.size, true);
      continue;
    }
    const next: Placed = { cell: target, rooms };
    occupy(u.lesson, next, u.size, true);
    const after = localPenalty(u.lesson, days);
    const delta = after - before;
    if (delta <= 0 || random() < Math.exp(-delta / Math.max(0.01, temperature))) {
      placed[ui] = next;
    } else {
      occupy(u.lesson, next, u.size, false);
      occupy(u.lesson, cur, u.size, true);
    }
    temperature = Math.max(0.01, temperature * 0.9995);
    report(70 + Math.min(localIter / maxIterations, (now() - started) / Math.max(1, sweepEnd - started)) * 29);
  }

  // ───────────── Kết quả ─────────────
  for (const [ui, p] of placed.entries()) {
    if (!p) continue;
    const u = units[ui]!;
    const l = lessons[u.lesson]!;
    (blockCells(p.cell, u.size) ?? []).forEach((c, k) => {
      placements.push({
        assignmentId: l.assignmentId,
        day: input.days[dayOfCell(c)]!,
        period: input.periods[periodOfCell(c)]!.no,
        roomId: p.rooms[k] ?? null,
        locked: false,
      });
    });
  }
  const placedPer = new Map<string, number>();
  for (const p of placements) placedPer.set(p.assignmentId, (placedPer.get(p.assignmentId) ?? 0) + 1);

  const parts: Record<keyof SolverWeights, number> = { gaps: 0, maxPerDay: 0, sameDay: 0, double: 0, balance: 0 };
  for (let ti = 0; ti < input.teachers.length; ti++) {
    for (let di = 0; di < D; di++) {
      const ps: number[] = [];
      for (let pi = 0; pi < P; pi++) if (teacherBusy[ti]![di * P + pi] !== -1) ps.push(input.periods[pi]!.no);
      parts.gaps += gapsOf(ps);
    }
  }
  for (let ci = 0; ci < input.classes.length; ci++) {
    const c = classPenalty(ci).parts;
    parts.maxPerDay += c.maxPerDay;
    parts.sameDay += c.sameDay;
    parts.double += c.double;
    parts.balance += Math.round(c.balance * 10) / 10;
  }
  const penalty =
    w.gaps * parts.gaps + w.maxPerDay * parts.maxPerDay + w.sameDay * parts.sameDay + w.double * parts.double + w.balance * parts.balance;

  const unplaced = explainUnplaced(input, lessons, placedPer, classAllowed, teacherAllowed, teacherUnavailableCount, roomsOfKind, N);
  hooks.onProgress?.(100, placements.length, totalPeriods);
  return {
    placements,
    unplaced,
    totalPeriods,
    placedPeriods: placements.length,
    penalty: Math.round(penalty * 10) / 10,
    penaltyParts: parts,
    iterations,
    warnings,
    stoppedBy,
  };
}

// Lý do không xếp đủ, theo thứ tự từ chắc chắn nhất (thiếu sức chứa) tới chung chung (hết ô chung sau khi xếp).
function explainUnplaced(
  input: SolverInput,
  lessons: (SolverInput['lessons'][number] & { ci: number; ti: number })[],
  placedPer: Map<string, number>,
  classAllowed: boolean[][],
  teacherAllowed: boolean[][],
  unavailableCount: number[],
  roomsOfKind: Map<string, string[]>,
  N: number,
): SolverUnplaced[] {
  const count = (a: boolean[]) => a.reduce((s, x) => s + (x ? 1 : 0), 0);
  const teacherNeed = new Map<number, number>();
  const classNeed = new Map<number, number>();
  const roomNeed = new Map<string, number>();
  for (const l of lessons) {
    teacherNeed.set(l.ti, (teacherNeed.get(l.ti) ?? 0) + l.periodsPerWeek);
    classNeed.set(l.ci, (classNeed.get(l.ci) ?? 0) + l.periodsPerWeek);
    if (l.roomKind) roomNeed.set(l.roomKind, (roomNeed.get(l.roomKind) ?? 0) + l.periodsPerWeek);
  }
  const out: SolverUnplaced[] = [];
  for (const l of lessons) {
    const missing = l.periodsPerWeek - (placedPer.get(l.assignmentId) ?? 0);
    if (missing <= 0) continue;
    const reasons: string[] = [];
    const cls = input.classes[l.ci];
    const teacher = input.teachers[l.ti];
    if (!cls || !teacher) {
      out.push({ assignmentId: l.assignmentId, classId: l.classId, className: cls?.name ?? '?', subjectName: l.subjectName, teacherName: teacher?.name ?? '?', missing, reasons: ['Thiếu dữ liệu lớp hoặc giáo viên của phân công'] });
      continue;
    }
    // Ô trống của giáo viên = ô họ không bận và ít nhất một lớp họ dạy học được ô đó.
    const teacherFree = teacherAllowed[l.ti]!.reduce(
      (s, ok, c) => s + (ok && lessons.some((x) => x.ti === l.ti && x.ci >= 0 && classAllowed[x.ci]![c]) ? 1 : 0),
      0,
    );
    const tNeed = teacherNeed.get(l.ti) ?? 0;
    if (tNeed > teacherFree) {
      const off = unavailableCount[l.ti] ?? 0;
      reasons.push(
        off > 0
          ? `${teacher.name} đã khai bận ${off} tiết, chỉ còn ${teacherFree} ô trống cho ${tNeed} tiết cần dạy`
          : `${teacher.name} cần dạy ${tNeed} tiết nhưng chỉ có ${teacherFree} ô trống trong tuần`,
      );
    }
    const classFree = count(classAllowed[l.ci]!);
    const cNeed = classNeed.get(l.ci) ?? 0;
    if (cNeed > classFree) {
      reasons.push(`Lớp ${cls.name} cần ${cNeed} tiết nhưng chỉ có ${classFree} ô học (theo buổi học và tiết cố định)`);
    } else {
      // Ô lớp học được mà ít nhất một giáo viên của lớp rảnh (tiết bận/tiết cố định của giáo viên có thể trùng nhau).
      let usable = 0;
      for (let c = 0; c < N; c++) {
        if (classAllowed[l.ci]![c] && lessons.some((x) => x.ci === l.ci && x.ti >= 0 && teacherAllowed[x.ti]![c])) usable++;
      }
      if (cNeed > usable) {
        reasons.push(`Lớp ${cls.name} cần ${cNeed} tiết nhưng chỉ có ${usable} ô mà giáo viên của lớp rảnh (do tiết bận hoặc tiết cố định của giáo viên)`);
      }
    }
    if (l.roomKind) {
      const rooms = roomsOfKind.get(l.roomKind) ?? [];
      if (rooms.length === 0) reasons.push(`Môn ${l.subjectName} cần phòng loại "${l.roomKind}" nhưng trường chưa có phòng loại này`);
      else if ((roomNeed.get(l.roomKind) ?? 0) > rooms.length * N) {
        reasons.push(`Các môn cần phòng "${l.roomKind}" cần ${roomNeed.get(l.roomKind)} tiết nhưng ${rooms.length} phòng chỉ có ${rooms.length * N} ô`);
      }
    }
    let common = 0;
    for (let c = 0; c < N; c++) if (classAllowed[l.ci]![c] && teacherAllowed[l.ti]![c]) common++;
    if (common < l.periodsPerWeek) {
      reasons.push(`Lớp ${cls.name} và ${teacher.name} chỉ có ${common} ô trống chung cho ${l.periodsPerWeek} tiết ${l.subjectName}`);
    }
    if (reasons.length === 0) {
      reasons.push(
        `Không còn ô trống chung của lớp ${cls.name}, ${teacher.name}${l.roomKind ? ` và phòng "${l.roomKind}"` : ''} sau khi xếp các tiết khác; thử bỏ khoá bớt ô, giảm ràng buộc mềm hoặc chạy lại với hạt giống khác`,
      );
    }
    out.push({ assignmentId: l.assignmentId, classId: l.classId, className: cls.name, subjectName: l.subjectName, teacherName: teacher.name, missing, reasons });
  }
  return out.sort((a, b) => a.className.localeCompare(b.className, 'vi') || a.subjectName.localeCompare(b.subjectName, 'vi'));
}

// Kiểm một kết quả có thoả mọi ràng buộc cứng không (dùng trong unit test và để chặn lưu kết quả sai). Trả danh sách lỗi.
export function hardViolations(input: SolverInput, placements: readonly SolverPlacement[]): string[] {
  const problems: string[] = [];
  const lesson = new Map(input.lessons.map((l) => [l.assignmentId, l]));
  const cls = new Map(input.classes.map((c) => [c.id, c]));
  const teacher = new Map(input.teachers.map((t) => [t.id, t]));
  const room = new Map(input.rooms.map((r) => [r.id, r]));
  const used = new Set<string>();
  const per = new Map<string, number>();
  for (const p of placements) {
    const l = lesson.get(p.assignmentId);
    if (!l) {
      problems.push(`Phân công lạ ${p.assignmentId}`);
      continue;
    }
    per.set(l.assignmentId, (per.get(l.assignmentId) ?? 0) + 1);
    const period = input.periods.find((x) => x.no === p.period);
    if (!input.days.includes(p.day) || !period) problems.push(`Ngoài khung tiết: ${p.day}/${p.period}`);
    const c = cls.get(l.classId);
    const t = teacher.get(l.teacherId);
    if (c && c.sessions !== 'BOTH' && period && period.session !== c.sessions) problems.push(`Lớp ${c.name} không học buổi này (${p.day}/${p.period})`);
    if (c?.blocked.some((b) => b.day === p.day && b.period === p.period)) problems.push(`Lớp ${c.name} có tiết cố định ${p.day}/${p.period}`);
    if (t?.blocked.some((b) => b.day === p.day && b.period === p.period)) problems.push(`${t.name} bận tiết cố định ${p.day}/${p.period}`);
    if (!p.locked && t?.unavailable.some((b) => b.day === p.day && b.period === p.period)) problems.push(`${t.name} đã khai bận ${p.day}/${p.period}`);
    for (const key of [`c:${l.classId}`, `t:${l.teacherId}`, ...(p.roomId ? [`r:${p.roomId}`] : [])]) {
      const k = `${key}:${p.day}:${p.period}`;
      if (used.has(k)) problems.push(`Trùng ${key} ${p.day}/${p.period}`);
      used.add(k);
    }
    if (l.roomKind && !p.locked) {
      if (!p.roomId || room.get(p.roomId)?.kind !== l.roomKind) problems.push(`${l.subjectName} thiếu phòng "${l.roomKind}" ở ${p.day}/${p.period}`);
    }
  }
  for (const [id, n] of per) {
    const l = lesson.get(id)!;
    if (n > l.periodsPerWeek) problems.push(`${l.subjectName}: xếp ${n}/${l.periodsPerWeek} tiết`);
  }
  return problems;
}
