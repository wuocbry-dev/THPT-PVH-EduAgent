"use client";

import {
  CLASS_SESSION_NAMES,
  CLASS_SESSIONS,
  ROLLOVER_GROUP_NAMES,
  YEAR_OUTCOME_NAMES,
  type ClassSessions,
  type RolloverAction,
  type RolloverCheckKey,
  type RolloverClassInput,
  type RolloverDraftDto,
  type RolloverPlanInput,
  type RolloverPreviewDto,
  type RolloverStatusDto,
} from "@pvh/shared";
import { useState } from "react";
import { formatIsoDay } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  DataState,
  DateInput,
  errorClass,
  Input,
  Section,
  Select,
  Skeleton,
  Table,
  Textarea,
  useConfirm,
  useToast,
} from "@/shared/ui";
import { getRolloverDraft, getRolloverStatus, previewRollover, runRollover, undoRollover } from "../api/rollover-api";
import { PendingPlacement } from "./pending-placement";
import { ElectivesText } from "./rollover-parts";
import { RolloverStatusPanel } from "./rollover-status";

const STEPS = ["Kiểm tra năm cũ", "Năm học mới", "Lớp năm mới", "Xếp học sinh", "Chép cấu hình dạy học", "Xác nhận"] as const;
const GRADES = [10, 11, 12];

type StudentChoice = { action: RolloverAction; classKey: string | null; note: string };
type OverrideChoice = { on: boolean; toClassKey: string; periods: number };

interface WizardState {
  skips: Partial<Record<RolloverCheckKey, string>>;
  year: RolloverPlanInput["year"];
  classes: RolloverClassInput[];
  students: Record<string, StudentChoice>;
  copyGradeQuotas: boolean;
  overrides: OverrideChoice[];
  assignments: boolean[];
}

function initialState(d: RolloverDraftDto): WizardState {
  return {
    skips: {},
    year: d.year,
    classes: d.classes.map((c) => ({
      key: c.key,
      fromClassId: c.fromClassId,
      name: c.name,
      gradeLevel: c.gradeLevel,
      subjectCombo: c.subjectCombo,
      sessions: c.sessions,
      homeroomTeacherId: c.homeroomTeacherId,
    })),
    students: Object.fromEntries(
      d.students
        .filter((s) => s.status === "STUDYING")
        .map((s) => {
          const action: RolloverAction = s.group === "PROMOTE" || s.group === "REPEAT" ? "CLASS" : s.group === "GRADUATE" ? "GRADUATE" : "PENDING";
          return [s.studentId, { action, classKey: action === "CLASS" ? s.suggestedClassKey : null, note: "" }];
        }),
    ),
    copyGradeQuotas: true,
    // Ghi đè định mức cũ là số tiết của khối cũ: mặc định không chép dòng nào BGH chưa xem.
    overrides: d.overrides.map((o) => ({ on: false, toClassKey: o.toClassKey ?? "", periods: o.periodsPerWeek })),
    assignments: d.assignments.map(() => true),
  };
}

function buildPlan(d: RolloverDraftDto, st: WizardState): RolloverPlanInput {
  const keys = new Set(st.classes.map((c) => c.key));
  return {
    skips: Object.entries(st.skips)
      .filter(([, reason]) => reason?.trim())
      .map(([key, reason]) => ({ key: key as RolloverCheckKey, reason: reason!.trim() })),
    year: st.year,
    classes: st.classes.map((c) => ({ ...c, name: c.name.trim(), subjectCombo: c.subjectCombo?.trim() || null })),
    students: Object.entries(st.students).map(([studentId, s]) => ({
      studentId,
      action: s.action,
      classKey: s.action === "CLASS" && s.classKey && keys.has(s.classKey) ? s.classKey : null,
      note: s.note.trim() || null,
    })),
    copyGradeQuotas: st.copyGradeQuotas,
    overrides: d.overrides.flatMap((o, i) => {
      const c = st.overrides[i]!;
      return c.on && keys.has(c.toClassKey) ? [{ fromClassId: o.fromClassId, subjectId: o.subjectId, toClassKey: c.toClassKey, periodsPerWeek: c.periods }] : [];
    }),
    assignments: d.assignments.flatMap((a, i) =>
      st.assignments[i] && keys.has(a.classKey)
        ? [{ classKey: a.classKey, subjectId: a.subjectId, teacherId: a.teacherId, semesterNumber: a.semesterNumber, periodsPerWeek: a.periodsPerWeek }]
        : [],
    ),
  };
}

// Giá trị ô "Xếp vào": khoá lớp | PENDING | GRADUATE.
const choiceValue = (c: StudentChoice) => (c.action === "CLASS" ? (c.classKey ?? "") : c.action);

// Trình hướng dẫn "Kết thúc năm học" (bước 35, chỉ BGH): sáu bước, mỗi bước chỉ xem trước; ghi một lần ở bước Xác nhận.
function Wizard({ draft, onDone }: { draft: RolloverDraftDto; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [st, setSt] = useState<WizardState>(() => initialState(draft));
  const [preview, setPreview] = useState<RolloverPreviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [classFilter, setClassFilter] = useState(draft.students[0]?.fromClassId ?? "");
  const [lowOnly, setLowOnly] = useState(false);
  const [reassignedOnly, setReassignedOnly] = useState(false);
  const ask = useConfirm();
  const toast = useToast();
  const update = (patch: Partial<WizardState>) => (setSt((s) => ({ ...s, ...patch })), setPreview(null));

  const check = draft.check;
  const hard = check.items.filter((i) => i.hard);
  const soft = check.items.filter((i) => !i.hard);
  const teachers = draft.teachers.filter((t) => !t.inactive);
  const classByKey = new Map(st.classes.map((c) => [c.key, c]));
  const oldClasses = [...new Map(draft.students.map((s) => [s.fromClassId, s.fromClassName])).entries()];

  async function runPreview(goTo?: number) {
    setError(null);
    setBusy(true);
    try {
      setPreview(await previewRollover(buildPlan(draft, st)));
      if (goTo !== undefined) setStep(goTo);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function onRun() {
    if (!preview?.ok) return;
    const s = preview.summary;
    const ok = await ask({
      title: `Chuyển sang năm học ${st.year.name}?`,
      message: `Năm học ${st.year.name} thành năm hiện hành; năm học ${check.fromYear?.name} chỉ còn xem được (không nhập điểm, rèn luyện, phân công, lớp). ${s.promote} em lên lớp, ${s.repeat} em ở lại, ${s.pending} em chờ xếp lớp, ${s.graduate} em ra trường (tài khoản tự khoá sau một thời gian). Học sinh và giáo viên nhận thông báo. Chỉ hoàn tác được trong 24 giờ và khi năm mới chưa có dữ liệu mới.`,
      confirmLabel: "Chuyển năm học",
      tone: "danger",
    });
    if (!ok) return;
    setError(null);
    setBusy(true);
    try {
      await runRollover(buildPlan(draft, st));
      toast.success(`Đã chuyển sang năm học ${st.year.name}.`);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const setClass = (key: string, patch: Partial<RolloverClassInput>) =>
    update({ classes: st.classes.map((c) => (c.key === key ? { ...c, ...patch } : c)) });
  const setStudent = (id: string, patch: Partial<StudentChoice>) => update({ students: { ...st.students, [id]: { ...st.students[id]!, ...patch } } });
  const studentRows = draft.students.filter((s) => {
    if (classFilter && s.fromClassId !== classFilter) return false;
    if (lowOnly && s.lowElectives === 0) return false;
    if (reassignedOnly) {
      const c = st.students[s.studentId];
      return !!c && choiceValue(c) !== (s.suggestedClassKey ?? (s.group === "GRADUATE" ? "GRADUATE" : "PENDING"));
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <ol className="flex flex-wrap gap-2" aria-label="Các bước">
        {STEPS.map((label, i) => (
          <li key={label}>
            <Button size="sm" variant={i === step ? "primary" : "secondary"} aria-current={i === step ? "step" : undefined} onClick={() => (i === 5 ? void runPreview(5) : setStep(i))}>
              {i + 1}. {label}
            </Button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <Section title="1. Kiểm tra năm cũ" headingLevel={3} description={`Năm học ${check.fromYear?.name}: mọi học kỳ phải khoá sổ và đã chốt tổng kết cả năm. Việc còn dở khác bỏ qua được nếu ghi lý do.`}>
          {check.items.length === 0 && <Alert tone="success">Năm học cũ đã xong mọi việc, có thể đi tiếp.</Alert>}
          {hard.map((i) => (
            <Alert key={i.key} tone="danger" title={`${i.label}: ${i.count}`}>
              Cần hoàn tất trước khi chuyển năm học. {i.details.length > 0 && `(${i.details.join(", ")})`}
            </Alert>
          ))}
          {soft.map((i) => (
            <div key={i.key} className="space-y-2 rounded-2xl border border-border p-3">
              <p className="font-medium">
                {i.label}: {i.count}
              </p>
              {i.details.length > 0 && <p className="text-sm text-muted">{i.details.join("; ")}</p>}
              <label className="block space-y-1 text-sm">
                <span>Lý do bỏ qua (bắt buộc nếu không hoàn tất)</span>
                <Textarea rows={2} maxLength={300} value={st.skips[i.key] ?? ""} onChange={(e) => update({ skips: { ...st.skips, [i.key]: e.target.value } })} />
              </label>
            </div>
          ))}
        </Section>
      )}

      {step === 1 && (
        <Section title="2. Năm học mới" headingLevel={3} description="Gợi ý từ ngày của năm cũ cộng một năm; sửa được.">
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className="block">Tên năm học</span>
              <Input value={st.year.name} maxLength={9} onChange={(e) => update({ year: { ...st.year, name: e.target.value } })} className="w-32" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block">Ngày bắt đầu</span>
              <DateInput value={st.year.startDate} onValueChange={(v) => update({ year: { ...st.year, startDate: v } })} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block">Ngày kết thúc</span>
              <DateInput value={st.year.endDate} onValueChange={(v) => update({ year: { ...st.year, endDate: v } })} />
            </label>
          </div>
          {st.year.semesters.map((s, i) => {
            const setSem = (patch: Partial<typeof s>) => update({ year: { ...st.year, semesters: st.year.semesters.map((x, j) => (j === i ? { ...x, ...patch } : x)) } });
            return (
              <div key={s.number} className="flex flex-wrap items-end gap-3">
                <span className="w-24 pb-2 text-sm font-medium">{s.name}</span>
                <label className="space-y-1 text-sm">
                  <span className="block">Bắt đầu</span>
                  <DateInput value={s.startDate} onValueChange={(v) => setSem({ startDate: v })} />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="block">Kết thúc</span>
                  <DateInput value={s.endDate} onValueChange={(v) => setSem({ endDate: v })} />
                </label>
              </div>
            );
          })}
        </Section>
      )}

      {step === 2 && (
        <Section
          title="3. Lớp năm mới"
          headingLevel={3}
          description="Lớp kế tiếp giữ tổ hợp, buổi học và chủ nhiệm cũ (sửa được). Lớp 10 mới trống, chưa có tổ hợp, nhận học sinh qua nhập Excel sau khi chuyển. Lớp 12 không có lớp kế tiếp."
        >
          <Table dense stickyFirstColumn label="Lớp năm mới">
            <thead className="border-b border-border">
              <tr>
                <th className="px-2 py-2">Tên lớp</th>
                <th className="px-2 py-2">Khối</th>
                <th className="px-2 py-2">Dựng từ lớp</th>
                <th className="px-2 py-2">Tổ hợp</th>
                <th className="px-2 py-2">Buổi học</th>
                <th className="px-2 py-2">Chủ nhiệm</th>
                <th className="px-2 py-2">
                  <span className="sr-only">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {st.classes.map((c) => {
                const d = draft.classes.find((x) => x.key === c.key);
                return (
                  <tr key={c.key}>
                    <td className="px-2 py-1">
                      <Input dense aria-label="Tên lớp" value={c.name} maxLength={20} onChange={(e) => setClass(c.key, { name: e.target.value })} className="w-28" />
                      {d?.unusualName && <span className="block text-xs text-warning">Tên lạ: kiểm tra lại</span>}
                    </td>
                    <td className="px-2 py-1">
                      <Select dense aria-label={`Khối của lớp ${c.name}`} value={c.gradeLevel} onChange={(e) => setClass(c.key, { gradeLevel: Number(e.target.value) })} className="w-20">
                        {GRADES.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-2 py-1 text-sm text-muted">{d?.fromClassName ? (c.key.startsWith("n") ? `${d.fromClassName} (lớp mới)` : d.fromClassName) : "Thêm tay"}</td>
                    <td className="px-2 py-1">
                      <Input dense aria-label={`Tổ hợp của lớp ${c.name}`} value={c.subjectCombo ?? ""} maxLength={100} onChange={(e) => setClass(c.key, { subjectCombo: e.target.value })} className="w-44" />
                    </td>
                    <td className="px-2 py-1">
                      <Select dense aria-label={`Buổi học của lớp ${c.name}`} value={c.sessions} onChange={(e) => setClass(c.key, { sessions: e.target.value as ClassSessions })} className="w-32">
                        {CLASS_SESSIONS.map((x) => (
                          <option key={x} value={x}>
                            {CLASS_SESSION_NAMES[x]}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-2 py-1">
                      <Select dense aria-label={`Chủ nhiệm lớp ${c.name}`} value={c.homeroomTeacherId ?? ""} onChange={(e) => setClass(c.key, { homeroomTeacherId: e.target.value || null })} className="w-48">
                        <option value="">— Chưa chọn —</option>
                        {teachers.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-2 py-1">
                      <Button size="sm" variant="ghost" onClick={() => update({ classes: st.classes.filter((x) => x.key !== c.key) })}>
                        Bỏ lớp
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              update({
                classes: [...st.classes, { key: `x${Date.now()}`, fromClassId: null, name: "", gradeLevel: 10, subjectCombo: null, sessions: "BOTH", homeroomTeacherId: null }],
              })
            }
          >
            Thêm lớp
          </Button>
        </Section>
      )}

      {step === 3 && (
        <Section
          title="4. Xếp học sinh"
          headingLevel={3}
          description="Theo kết quả cuối năm: lên lớp vào lớp kế tiếp, ở lại vào lớp cùng khối, chờ kiểm tra lại / rèn luyện hè để chờ xếp lớp, lớp 12 đạt thì ra trường. Em đã nghỉ, chuyển trường không đưa sang. Hệ thống không tự chuyển em nào khác tổ hợp: BGH sửa tay lớp đích (ghi lý do nếu cần)."
        >
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className="block">Lớp năm cũ</span>
              <Select value={classFilter} onChange={(e) => setClassFilter(e.target.value)} className="w-auto">
                <option value="">Tất cả lớp</option>
                {oldClasses.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
            <Checkbox label={`Môn lựa chọn có ĐTB < ${String(draft.electiveBelow).replace(".", ",")}`} checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            <Checkbox label="Chỉ em xếp khác gợi ý" checked={reassignedOnly} onChange={(e) => setReassignedOnly(e.target.checked)} />
          </div>
          <Table dense stickyFirstColumn label="Xếp học sinh vào năm mới">
            <thead className="border-b border-border">
              <tr>
                <th className="px-2 py-2">Học sinh</th>
                <th className="px-2 py-2">Lớp cũ</th>
                <th className="px-2 py-2">Kết quả cuối năm</th>
                <th className="px-2 py-2">Môn lựa chọn (ĐTB cả năm)</th>
                <th className="px-2 py-2">Xếp vào</th>
                <th className="px-2 py-2">Lý do (tuỳ chọn)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {studentRows.map((s) => {
                const c = st.students[s.studentId];
                const suggested = s.suggestedClassKey ?? (s.group === "GRADUATE" ? "GRADUATE" : "PENDING");
                const changed = !!c && choiceValue(c) !== suggested;
                return (
                  <tr key={s.studentId} className={c ? "" : "text-muted"}>
                    <td className="px-2 py-1 whitespace-nowrap">
                      {s.fullName} <span className="font-mono text-xs text-muted">{s.studentCode}</span>
                    </td>
                    <td className="px-2 py-1">{s.fromClassName}</td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      {s.outcome ? YEAR_OUTCOME_NAMES[s.outcome] : "Chưa có"} <Badge tone={s.group === "LEFT" ? "neutral" : "primary"}>{ROLLOVER_GROUP_NAMES[s.group]}</Badge>
                    </td>
                    <td className="px-2 py-1">
                      <ElectivesText electives={s.electives} below={draft.electiveBelow} />
                    </td>
                    <td className="px-2 py-1">
                      {c ? (
                        <Select
                          dense
                          aria-label={`Xếp ${s.fullName} vào`}
                          value={choiceValue(c)}
                          onChange={(e) => {
                            const v = e.target.value;
                            setStudent(s.studentId, v === "PENDING" || v === "GRADUATE" ? { action: v, classKey: null } : { action: "CLASS", classKey: v || null });
                          }}
                          className="w-44"
                        >
                          <option value="">— Chọn lớp —</option>
                          {st.classes
                            .filter((k) => k.gradeLevel === s.gradeLevel || k.gradeLevel === s.gradeLevel + 1)
                            .map((k) => (
                              <option key={k.key} value={k.key}>
                                {k.name || "(chưa đặt tên)"}
                              </option>
                            ))}
                          <option value="PENDING">Chờ xếp lớp</option>
                          {s.gradeLevel === 12 && <option value="GRADUATE">Ra trường</option>}
                        </Select>
                      ) : (
                        "Không đưa sang"
                      )}
                      {changed && <span className="block text-xs text-warning">Khác gợi ý</span>}
                    </td>
                    <td className="px-2 py-1">
                      {c && changed && (
                        <Input dense aria-label={`Lý do xếp ${s.fullName}`} value={c.note} maxLength={300} onChange={(e) => setStudent(s.studentId, { note: e.target.value })} className="w-52" />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Section>
      )}

      {step === 4 && (
        <Section
          title="5. Chép cấu hình dạy học"
          headingLevel={3}
          description="Phân công gợi ý: cùng giáo viên dạy cùng môn ở lớp kế tiếp (giáo viên đã khoá để trống); chỉ là bản gợi ý, sửa tiếp ở trang Phân công. Tiết cố định và khung tiết giữ nguyên. Thời khoá biểu không chép."
        >
          <Checkbox
            label={`Chép định mức tiết theo khối (${draft.gradeQuotas} dòng)`}
            checked={st.copyGradeQuotas}
            onChange={(e) => update({ copyGradeQuotas: e.target.checked })}
          />
          <h4 className="font-medium">Ghi đè định mức theo lớp (gán cho lớp kế tiếp)</h4>
          {draft.overrides.length === 0 ? (
            <p className="text-sm text-muted">Năm cũ không có ghi đè định mức theo lớp.</p>
          ) : (
            <Table dense label="Ghi đè định mức theo lớp">
              <thead className="border-b border-border">
                <tr>
                  <th className="px-2 py-2">Chép</th>
                  <th className="px-2 py-2">Lớp cũ – môn</th>
                  <th className="px-2 py-2">Gán cho lớp</th>
                  <th className="px-2 py-2">Số tiết/tuần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {draft.overrides.map((o, i) => {
                  const c = st.overrides[i]!;
                  const setO = (patch: Partial<OverrideChoice>) => update({ overrides: st.overrides.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                  return (
                    <tr key={`${o.fromClassId}:${o.subjectId}`}>
                      <td className="px-2 py-1">
                        <input type="checkbox" className="size-4" aria-label={`Chép ghi đè ${o.fromClassName} – ${o.subjectName}`} checked={c.on} disabled={!c.toClassKey} onChange={(e) => setO({ on: e.target.checked })} />
                      </td>
                      <td className="px-2 py-1">
                        {o.fromClassName} – {o.subjectName}
                      </td>
                      <td className="px-2 py-1">
                        <Select dense aria-label="Gán cho lớp" value={c.toClassKey} onChange={(e) => setO({ toClassKey: e.target.value })} className="w-32">
                          <option value="">— Không gán —</option>
                          {st.classes.map((k) => (
                            <option key={k.key} value={k.key}>
                              {k.name}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="px-2 py-1">
                        <Input dense type="number" min={0} max={20} aria-label="Số tiết/tuần" value={c.periods} onChange={(e) => setO({ periods: Number(e.target.value) })} className="w-20" />
                        <span className="block text-xs text-warning">Cần kiểm tra số tiết (đây là số tiết của khối cũ)</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
          <h4 className="font-medium">Phân công gợi ý ({st.assignments.filter(Boolean).length}/{draft.assignments.length})</h4>
          {draft.assignments.length === 0 ? (
            <p className="text-sm text-muted">Không có phân công nào để gợi ý.</p>
          ) : (
            <Table dense label="Phân công gợi ý">
              <thead className="border-b border-border">
                <tr>
                  <th className="px-2 py-2">Chép</th>
                  <th className="px-2 py-2">Lớp năm mới</th>
                  <th className="px-2 py-2">Môn</th>
                  <th className="px-2 py-2">Giáo viên</th>
                  <th className="px-2 py-2">Phạm vi</th>
                  <th className="px-2 py-2 text-right">Tiết/tuần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {draft.assignments.map((a, i) => (
                  <tr key={`${a.classKey}:${a.subjectId}:${a.semesterNumber ?? "y"}`}>
                    <td className="px-2 py-1">
                      <input
                        type="checkbox"
                        className="size-4"
                        aria-label={`Chép phân công ${a.subjectName} cho ${a.teacherName}`}
                        checked={st.assignments[i]}
                        onChange={(e) => update({ assignments: st.assignments.map((x, j) => (j === i ? e.target.checked : x)) })}
                      />
                    </td>
                    <td className="px-2 py-1">
                      {classByKey.get(a.classKey)?.name ?? "(lớp đã bỏ)"} <span className="text-xs text-muted">(từ {a.fromClassName})</span>
                    </td>
                    <td className="px-2 py-1">{a.subjectName}</td>
                    <td className="px-2 py-1">{a.teacherName}</td>
                    <td className="px-2 py-1">{a.semesterNumber === null ? "Cả năm" : `Học kỳ ${a.semesterNumber === 1 ? "I" : "II"}`}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{a.periodsPerWeek}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {draft.skippedAssignments.length > 0 && (
            <Alert tone="info" title="Để trống (cần phân công mới)">
              <ul className="list-disc pl-5">
                {draft.skippedAssignments.map((s) => (
                  <li key={`${s.className}:${s.subjectName}`}>
                    {s.className} – {s.subjectName}: {s.reason}
                  </li>
                ))}
              </ul>
            </Alert>
          )}
        </Section>
      )}

      {step === 5 && (
        <Section title="6. Xác nhận" headingLevel={3} description="Tóm tắt toàn bộ. Chỉ khi bấm Chuyển năm học mọi thay đổi mới được ghi, trong một lần.">
          {busy && !preview && <Skeleton />}
          {preview && (
            <div className="space-y-4">
              <p className="text-sm">
                Năm học mới <strong>{st.year.name}</strong> ({formatIsoDay(st.year.startDate)} – {formatIsoDay(st.year.endDate)}).
              </p>
              <dl className="grid gap-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
                {[
                  ["Lên lớp", preview.summary.promote],
                  ["Ở lại lớp", preview.summary.repeat],
                  ["Chờ xếp lớp", preview.summary.pending],
                  ["Ra trường", preview.summary.graduate],
                  ["Không đưa sang", preview.summary.left],
                  ["Xếp khác lớp gợi ý", preview.summary.reassigned],
                  ["Lớp năm mới", preview.summary.classes],
                  ["Phân công gợi ý", preview.summary.assignments],
                  ["Định mức theo khối", preview.summary.gradeQuotas],
                  ["Ghi đè theo lớp", preview.summary.overrides],
                ].map(([label, n]) => (
                  <div key={label} className="rounded-xl border border-border px-3 py-2">
                    <dt className="text-muted">{label}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{n}</dd>
                  </div>
                ))}
              </dl>
              {preview.errors.length > 0 && (
                <Alert tone="danger" title="Chưa chuyển được">
                  <ul className="list-disc pl-5">
                    {preview.errors.slice(0, 30).map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </Alert>
              )}
              {preview.warnings.length > 0 && (
                <Alert tone="warning" title="Cần xem lại">
                  <ul className="list-disc pl-5">
                    {preview.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </Alert>
              )}
              <div className="space-y-2">
                {preview.classes.map((c) => (
                  <details key={c.key} className="rounded-xl border border-border px-3 py-2">
                    <summary className="cursor-pointer text-sm">
                      <strong>{c.name}</strong> (khối {c.gradeLevel}) · {c.students.length} học sinh{c.homeroomName ? ` · chủ nhiệm: ${c.homeroomName}` : ""}
                    </summary>
                    <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                      {c.students.map((s) => (
                        <li key={s.studentId}>
                          {s.fullName} <span className="text-xs text-muted">({s.fromClassName}{s.reassigned ? ", xếp khác gợi ý" : ""})</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </div>
              <Button variant="danger" onClick={() => void onRun()} disabled={busy || !preview.ok}>
                Chuyển năm học
              </Button>
            </div>
          )}
        </Section>
      )}

      {error && <p className={errorClass}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        {step > 0 && (
          <Button variant="secondary" onClick={() => setStep(step - 1)}>
            Quay lại
          </Button>
        )}
        {step < 4 && <Button onClick={() => setStep(step + 1)}>Tiếp</Button>}
        {step === 4 && (
          <Button onClick={() => void runPreview(5)} disabled={busy}>
            Xem trước và xác nhận
          </Button>
        )}
        {step === 5 && (
          <Button variant="secondary" onClick={() => void runPreview()} disabled={busy}>
            Kiểm tra lại
          </Button>
        )}
      </div>
    </div>
  );
}

const loadDraft = (start: string) => (start ? getRolloverDraft() : Promise.resolve(null));

// Trang BGH "Kết thúc năm học": trạng thái lần chuyển (hoàn tác trong 24 giờ), xếp lớp em chờ, và trình hướng dẫn.
export function RolloverWizard() {
  const status = useData(getRolloverStatus, undefined);
  const [started, setStarted] = useState("");
  const draft = useData(loadDraft, started);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ask = useConfirm();
  const toast = useToast();
  const s: RolloverStatusDto | null = status.data;
  const active = !!s?.latest && !s.latest.undoneAt && s.latest.toYearName === s.currentYear?.name;

  async function onUndo() {
    if (!s?.latest) return;
    const ok = await ask({
      title: `Hoàn tác chuyển sang năm học ${s.latest.toYearName}?`,
      message: `Xoá lớp, học sinh trong lớp, định mức và phân công gợi ý của năm học ${s.latest.toYearName}; năm học ${s.latest.fromYearName} thành năm hiện hành trở lại; tài khoản học sinh ra trường đã bị khoá được mở lại. Học sinh và giáo viên nhận thông báo đính chính.`,
      confirmLabel: "Hoàn tác",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await undoRollover(s.latest.id);
      toast.success("Đã hoàn tác chuyển năm học.");
      status.reload();
      setStarted("");
    } catch (err) {
      setError(errorText(err));
      status.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <DataState loading={!s && !status.error} error={status.error} onRetry={status.reload} hasData={!!s}>
        {s && (
          <div className="space-y-8">
            <Section title="Lần chuyển gần nhất">
              <RolloverStatusPanel status={s} onUndo={() => void onUndo()} busy={busy} />
              {error && <p className={errorClass}>{error}</p>}
            </Section>
            {active && <PendingPlacement onChanged={status.reload} />}
            <Section
              title={`Kết thúc năm học ${s.currentYear?.name ?? ""}`}
              description="Mỗi bước chỉ xem trước; dữ liệu chỉ được ghi một lần khi bấm Chuyển năm học ở bước cuối."
            >
              {!started ? (
                <Button onClick={() => setStarted(String(Date.now()))} disabled={!s.currentYear}>
                  Bắt đầu trình hướng dẫn
                </Button>
              ) : (
                <DataState loading={!draft.data && !draft.error} error={draft.error} onRetry={draft.reload} hasData={!!draft.data}>
                  {draft.data &&
                    (draft.data.check.alreadyRolled ? (
                      <Alert tone="info">Năm học này đã được chuyển.</Alert>
                    ) : (
                      <Wizard
                        key={started}
                        draft={draft.data}
                        onDone={() => {
                          setStarted("");
                          status.reload();
                        }}
                      />
                    ))}
                </DataState>
              )}
            </Section>
          </div>
        )}
      </DataState>
    </div>
  );
}
