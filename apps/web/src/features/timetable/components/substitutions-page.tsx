"use client";

import { AssistantPageMark } from "@/shared/lib/assistant-page";
import {
  ABSENCE_SESSION_NAMES,
  ABSENCE_SESSIONS,
  TIMETABLE_DAY_NAMES,
  type AbsenceSession,
  type AbsentLessonDto,
  type TimetableSubstitutionDto,
} from "@pvh/shared";
import { useEffect, useState } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { formatIsoDay, vnToday } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import {
  absentLessons,
  cancelAbsence,
  cancelSubstitution,
  createAbsence,
  createSubstitutions,
  downloadSubstitutions,
  listAbsences,
  listSubstitutions,
  listTeachers,
  substitutionStats,
  updateSubstitution,
} from "../api/timetable-api";
import { errorText } from "./context";
import { Badge, Button, DateInput, Dialog, EmptyState, ErrorState, Field, Input, Section, Select, Skeleton, Table, useConfirm, useToast } from "@/shared/ui";

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayLabel = (date: string) => `${TIMETABLE_DAY_NAMES[((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1] ?? ""} ${formatIsoDay(date)}`;
const EMPTY = "__empty__";
const SKIP = "__skip__";

// Gửi lại với confirmUnavailable khi người dạy thay đã khai bận (chỉ cảnh báo, như xếp tay ở bước 17).
async function withConfirm<T>(ask: (q: string) => Promise<boolean>, run: (confirmed: boolean) => Promise<T>): Promise<T | undefined> {
  try {
    return await run(false);
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.message.includes("confirmUnavailable")) {
      if (!(await ask(`${err.message.replace(/\. Gửi confirmUnavailable=true.*$/, "")}.\n\nVẫn xếp dạy thay?`))) return undefined;
      return run(true);
    }
    throw err;
  }
}

// Bước 40: trang Dạy thay của BGH – ghi giáo viên nghỉ, sắp người dạy thay theo từng tiết, xem/huỷ/đổi, thống kê tháng.
export function SubstitutionsPage() {
  const [reload, setReload] = useState(0);
  // "Hôm nay" chỉ đọc sau khi trang chạy trên trình duyệt (không đọc giờ lúc dựng sẵn trang).
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => setToday(vnToday());
    tick();
  }, []);
  if (!today) return <Skeleton variant="table" />;
  return (
    <div className="space-y-10">
      <AssistantPageMark page={{ kind: "timetable", title: "Dạy thay" }} />
      <ArrangeSection today={today} onSaved={() => setReload((n) => n + 1)} />
      <ListSection key={`list-${reload}`} today={today} />
      <StatsSection key={`stats-${reload}`} today={today} />
    </div>
  );
}

function ArrangeSection({ today, onSaved }: { today: string; onSaved: () => void }) {
  const ask = useConfirm();
  const toast = useToast();
  const teachers = useData(listTeachers, undefined);
  const [teacherId, setTeacherId] = useState("");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [session, setSession] = useState<AbsenceSession>("FULL_DAY");
  const [reason, setReason] = useState("");
  const [lessons, setLessons] = useState<AbsentLessonDto[] | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = (l: AbsentLessonDto) => `${l.date}|${l.period}|${l.classId}`;

  async function find() {
    setError(null);
    setPending(true);
    try {
      const list = await absentLessons(teacherId, from, to, session);
      setLessons(list);
      // Mặc định: người đứng đầu danh sách (cùng môn/tổ, ít tiết dạy thay), không ai rảnh thì để trống; tiết đã có dạy thay thì bỏ qua.
      const used = new Set<string>();
      const next: Record<string, string> = {};
      for (const l of list) {
        if (l.existing) {
          next[key(l)] = SKIP;
          continue;
        }
        const pick = l.candidates.find((c) => !c.declaredBusy && !used.has(`${c.teacherId}|${l.date}|${l.period}`));
        next[key(l)] = pick?.teacherId ?? EMPTY;
        if (pick) used.add(`${pick.teacherId}|${l.date}|${l.period}`);
      }
      setChoice(next);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  async function save() {
    if (!lessons) return;
    setError(null);
    setPending(true);
    try {
      const items = lessons
        .filter((l) => choice[key(l)] !== SKIP)
        .map((l) => ({ date: l.date, period: l.period, classId: l.classId, substituteTeacherId: choice[key(l)] === EMPTY ? null : choice[key(l)]!, reason: reason || null }));
      // Ghi lịch nghỉ trước để người đang nghỉ không bao giờ được chọn dạy thay.
      await createAbsence({ teacherId, fromDate: from, toDate: to, session, reason: reason || null });
      if (items.length > 0) {
        const done = await withConfirm(ask, (confirmed) => createSubstitutions(items, confirmed));
        if (!done) return;
      }
      toast.success(`Đã ghi lịch nghỉ${items.length ? ` và ${items.length} tiết dạy thay` : ""}`);
      setLessons(null);
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Section title="Ghi giáo viên nghỉ và sắp người dạy thay" description="Chỉ ghi theo ngày: thời khoá biểu tuần không đổi, người dạy thay không có quyền nhập điểm lớp đó.">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Giáo viên nghỉ">
          {(p) => (
            <Select {...p} value={teacherId} onChange={(e) => { setTeacherId(e.target.value); setLessons(null); }}>
              <option value="">Chọn giáo viên</option>
              {teachers.data?.map((t) => (
                <option key={t.userId} value={t.userId}>
                  {t.fullName}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Từ ngày">{(p) => <DateInput {...p} value={from} onValueChange={(v) => { setFrom(v); if (v > to) setTo(v); setLessons(null); }} />}</Field>
        <Field label="Đến ngày">{(p) => <DateInput {...p} value={to} min={from} onValueChange={(v) => { setTo(v); setLessons(null); }} />}</Field>
        <Field label="Buổi">
          {(p) => (
            <Select {...p} value={session} onChange={(e) => { setSession(e.target.value as AbsenceSession); setLessons(null); }}>
              {ABSENCE_SESSIONS.map((s) => (
                <option key={s} value={s}>
                  {ABSENCE_SESSION_NAMES[s]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Lý do (tuỳ chọn)">{(p) => <Input {...p} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Tập huấn, ốm…" />}</Field>
      {teachers.error && <ErrorState message={teachers.error} onRetry={teachers.reload} />}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={find} loading={pending && !lessons} disabled={!teacherId || !from || !to}>
          Tìm các tiết cần dạy thay
        </Button>
      </div>
      {lessons && lessons.length === 0 && <EmptyState>Giáo viên không có tiết nào trong khoảng này (theo thời khoá biểu đang hiệu lực). Vẫn có thể ghi lịch nghỉ.</EmptyState>}
      {lessons && (
        <>
          {lessons.length > 0 && (
            <Table dense>
              <thead>
                <tr>
                  <th className="py-2 pr-3 text-left">Ngày, tiết</th>
                  <th className="py-2 pr-3 text-left">Lớp, môn</th>
                  <th className="py-2 text-left">Người dạy thay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lessons.map((l) => (
                  <tr key={key(l)}>
                    <td className="py-2 pr-3">
                      {dayLabel(l.date)} · tiết {l.period}
                    </td>
                    <td className="py-2 pr-3">
                      {l.className} · {l.subjectName}
                    </td>
                    <td className="py-2">
                      <Select
                        dense
                        aria-label={`Người dạy thay ${dayLabel(l.date)} tiết ${l.period} lớp ${l.className}`}
                        value={choice[key(l)] ?? EMPTY}
                        onChange={(e) => setChoice((c) => ({ ...c, [key(l)]: e.target.value }))}
                      >
                        {l.existing && <option value={SKIP}>Giữ dạy thay đã có ({l.existing.substituteTeacherName ?? "tiết trống"})</option>}
                        {l.candidates.map((c) => (
                          <option key={c.teacherId} value={c.teacherId}>
                            {c.teacherName}
                            {c.sameSubject ? " · cùng môn" : c.sameDepartment ? " · cùng tổ" : ""} · {c.monthCount} tiết tháng này
                            {c.declaredBusy ? " · đã khai bận" : ""}
                          </option>
                        ))}
                        <option value={EMPTY}>Để tiết trống (lớp tự học, báo học sinh)</option>
                        {!l.existing && <option value={SKIP}>Không ghi tiết này</option>}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <Button onClick={save} loading={pending}>
            Lưu lịch nghỉ{lessons.some((l) => choice[key(l)] !== SKIP) ? " và dạy thay" : ""}
          </Button>
        </>
      )}
    </Section>
  );
}

// Hàm tải đặt ở cấp module: useData tải lại khi hàm đổi, hàm khai báo trong component thì đổi mỗi lần vẽ → gọi API vô hạn (429).
async function loadList(k: string) {
  const [a, b] = k.split("|");
  const [subs, absences] = await Promise.all([listSubstitutions(a!, b!), listAbsences(a!, b!)]);
  return { subs, absences };
}

async function loadLesson(k: string) {
  const [teacher, date, period, classId] = k.split("|");
  return (await absentLessons(teacher!, date!, date!, "FULL_DAY")).find((l) => l.period === Number(period) && l.classId === classId) ?? null;
}

function ListSection({ today }: { today: string }) {
  const ask = useConfirm();
  const toast = useToast();
  const [from, setFrom] = useState(addDays(today, -7));
  const [to, setTo] = useState(addDays(today, 21));
  const data = useData(loadList, `${from}|${to}`);
  const [editing, setEditing] = useState<TimetableSubstitutionDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>, done: string) {
    setError(null);
    try {
      await fn();
      toast.success(done);
      data.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <Section title="Tiết dạy thay và lịch nghỉ">
      <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
        <Field label="Từ ngày">{(p) => <DateInput {...p} value={from} onValueChange={setFrom} />}</Field>
        <Field label="Đến ngày">{(p) => <DateInput {...p} value={to} min={from} onValueChange={setTo} />}</Field>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {data.error && <ErrorState message={data.error} onRetry={data.reload} />}
      {!data.data && !data.error && <Skeleton variant="table" />}
      {data.data && data.data.subs.length === 0 && <EmptyState>Không có tiết dạy thay nào trong khoảng này.</EmptyState>}
      {data.data && data.data.subs.length > 0 && (
        <Table dense>
          <thead>
            <tr>
              <th className="py-2 pr-3 text-left">Ngày, tiết</th>
              <th className="py-2 pr-3 text-left">Lớp, môn</th>
              <th className="py-2 pr-3 text-left">Giáo viên gốc</th>
              <th className="py-2 pr-3 text-left">Dạy thay</th>
              <th className="py-2 text-left">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.data.subs.map((s) => (
              <tr key={s.id}>
                <td className="py-2 pr-3">
                  {dayLabel(s.date)} · tiết {s.period}
                </td>
                <td className="py-2 pr-3">
                  {s.className} · {s.subjectName}
                </td>
                <td className="py-2 pr-3">{s.originalTeacherName}</td>
                <td className="py-2 pr-3">
                  {s.substituteTeacherName ?? <span className="text-muted">Tiết trống</span>}
                  {s.stale && (
                    <Badge tone="warning" className="ml-2">
                      Tiết gốc không còn trong thời khoá biểu
                    </Badge>
                  )}
                </td>
                <td className="py-2">
                  <div className="flex flex-wrap gap-2">
                    {!s.stale && (
                      <Button variant="secondary" size="sm" onClick={() => setEditing(s)}>
                        Đổi người
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () =>
                        (await ask(`Huỷ dạy thay ${dayLabel(s.date)} tiết ${s.period} lớp ${s.className}? Giáo viên gốc dạy lại như lịch (có báo cho giáo viên nếu ngày chưa qua).`)) &&
                        run(() => cancelSubstitution(s.id), "Đã huỷ dạy thay")
                      }
                    >
                      Huỷ
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {data.data && data.data.absences.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Giáo viên nghỉ</h3>
          <ul className="space-y-1 text-sm">
            {data.data.absences.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2">
                <span>
                  {a.teacherName}: {ABSENCE_SESSION_NAMES[a.session].toLowerCase()} {formatIsoDay(a.fromDate)}
                  {a.toDate !== a.fromDate ? ` – ${formatIsoDay(a.toDate)}` : ""}
                  {a.reason ? ` (${a.reason})` : ""}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => (await ask(`Huỷ lịch nghỉ của ${a.teacherName}? Tiết dạy thay đã ghi vẫn giữ nguyên.`)) && run(() => cancelAbsence(a.id), "Đã huỷ lịch nghỉ")}
                >
                  Huỷ lịch nghỉ
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {editing && <ChangeDialog sub={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); data.reload(); }} />}
    </Section>
  );
}

function ChangeDialog({ sub, onClose, onDone }: { sub: TimetableSubstitutionDto; onClose: () => void; onDone: () => void }) {
  const ask = useConfirm();
  const toast = useToast();
  const lesson = useData(loadLesson, `${sub.originalTeacherId}|${sub.date}|${sub.period}|${sub.classId}`);
  const [value, setValue] = useState(sub.substituteTeacherId ?? EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save() {
    setPending(true);
    setError(null);
    try {
      const done = await withConfirm(ask, (confirmed) => updateSubstitution(sub.id, value === EMPTY ? null : value, confirmed));
      if (done) {
        toast.success("Đã đổi người dạy thay");
        onDone();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  const current = sub.substituteTeacherId;
  return (
    <Dialog open onClose={onClose} title={`Đổi người dạy thay · ${dayLabel(sub.date)} tiết ${sub.period} lớp ${sub.className}`}>
      <div className="space-y-4">
        {lesson.error && <ErrorState message={lesson.error} onRetry={lesson.reload} />}
        {!lesson.data && !lesson.error && <Skeleton />}
        {lesson.data !== undefined && (
          <Field label="Người dạy thay">
            {(p) => (
              <Select {...p} value={value} onChange={(e) => setValue(e.target.value)}>
                {current && <option value={current}>{sub.substituteTeacherName} (hiện tại)</option>}
                {(lesson.data?.candidates ?? [])
                  .filter((c) => c.teacherId !== current)
                  .map((c) => (
                    <option key={c.teacherId} value={c.teacherId}>
                      {c.teacherName} · {c.monthCount} tiết tháng này{c.declaredBusy ? " · đã khai bận" : ""}
                    </option>
                  ))}
                <option value={EMPTY}>Để tiết trống (lớp tự học)</option>
              </Select>
            )}
          </Field>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          <Button onClick={save} loading={pending} disabled={value === (current ?? EMPTY)}>
            Lưu
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function StatsSection({ today }: { today: string }) {
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 7);
  });
  const [month, setMonth] = useState(months[0]!);
  const stats = useData(substitutionStats, month);
  const [error, setError] = useState<string | null>(null);
  return (
    <Section title="Thống kê dạy thay theo tháng" description="Chỉ đếm tiết đã dạy (ngày đã qua), có người dạy thay, chưa huỷ – để tính công.">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Tháng">
          {(p) => (
            <Select {...p} value={month} onChange={(e) => setMonth(e.target.value)} className="w-40">
              {months.map((m) => (
                <option key={m} value={m}>
                  {m.slice(5)}/{m.slice(0, 4)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Button variant="secondary" onClick={() => downloadSubstitutions(month).catch((err) => setError(errorText(err)))}>
          Xuất Excel
        </Button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {stats.error && <ErrorState message={stats.error} onRetry={stats.reload} />}
      {stats.data && stats.data.teachers.length === 0 && <EmptyState>Tháng này chưa có tiết dạy thay nào đã dạy.</EmptyState>}
      {stats.data && stats.data.teachers.length > 0 && (
        <Table dense>
          <thead>
            <tr>
              <th className="py-2 pr-3 text-left">Giáo viên</th>
              <th className="py-2 pr-3 text-left">Tổ</th>
              <th className="py-2 text-right">Số tiết</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {stats.data.teachers.map((t) => (
              <tr key={t.teacherId}>
                <td className="py-2 pr-3">{t.teacherName}</td>
                <td className="py-2 pr-3">{t.departmentName ?? "—"}</td>
                <td className="py-2 text-right tabular-nums">{t.count}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}
