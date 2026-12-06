"use client";

import {
  ASSESSMENT_CLASS_STATUS_NAMES,
  ASSESSMENT_TYPE_NAMES,
  ASSESSMENT_TYPES,
  type AssessmentType,
  type ScoreProgressDto,
} from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { formatDate, formatDateTime, toIsoDay } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { createAssessment, deleteAssessment, getProgress, getScoreContext, listAssessments, updateAssessment } from "../api/scores-api";
import { CancelAssessmentButton, CancelledBadge, RestoreAssessmentButton } from "./cancel-assessment";
import { SheetPanel } from "./sheet-panel";
import { Button, DateInput, EmptyState, errorClass, ErrorState, Input, Select, Skeleton, Table, useConfirm, usePrompt } from "@/shared/ui";
// Hạn nhập điểm chọn theo ngày: hết ngày đó theo giờ Việt Nam.
const endOfDayVn = (date: string) => `${date}T23:59:59+07:00`;
const loadProgress = (key: string) => {
  const [semesterId, type, grade] = key.split(":");
  return getProgress({ semesterId, type: (type || "") as AssessmentType | "", gradeLevel: grade ? Number(grade) : "" });
};

type ProgressAssessment = ScoreProgressDto["assessments"][number];

// Đợt đã huỷ của học kỳ đang xem (bước 36).
const loadCancelled = (semesterId: string) =>
  semesterId ? listAssessments({ semesterId }).then((rows) => rows.filter((a) => a.status === "CANCELLED")) : Promise.resolve([]);

// Cổng BGH: tạo đợt giữa kỳ/cuối kỳ dùng chung cho một khối, đặt hạn nhập điểm, xem tiến độ nhập điểm theo lớp,
// xem bảng điểm (chỉ xem) và đặt miễn kiểm tra. BGH không tự nhập điểm.
export function PrincipalScores() {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const ctx = useData(getScoreContext, undefined);
  const [semesterId, setSemesterId] = useState<string | null>(null);
  const [type, setType] = useState<AssessmentType | "">("");
  const [grade, setGrade] = useState<number | "">("");
  const [open, setOpen] = useState<{ assessmentId: string; classId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const semester = semesterId ?? ctx.data?.currentSemesterId ?? "";
  const progress = useData(loadProgress, `${semester}:${type}:${grade}`);
  // Bước 36: đợt đã huỷ không có trong tiến độ; liệt kê riêng để tra cứu và khôi phục.
  const cancelled = useData(loadCancelled, semester);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      progress.reload();
      cancelled.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const deadline = String(data.get("deadline"));
    void run(async () => {
      await createAssessment({
        type: data.get("type") as "GIUA_KY" | "CUOI_KY",
        semesterId: semester,
        subjectId: String(data.get("subjectId")),
        gradeLevel: Number(data.get("gradeLevel")),
        testDate: String(data.get("testDate")),
        description: String(data.get("description")).trim() || undefined,
        code: String(data.get("code")).trim() || undefined,
        entryDeadline: deadline ? endOfDayVn(deadline) : null,
      });
      form.reset();
    });
  }

  async function onDeadline(a: ProgressAssessment) {
    const value = await promptFor({
      title: `Hạn nhập điểm của ${a.code}`,
      label: "Hạn nhập điểm",
      hint: "Để trống nếu không đặt hạn.",
      kind: "date",
      defaultValue: a.entryDeadline ? toIsoDay(a.entryDeadline) : "",
      confirmLabel: "Lưu hạn",
    });
    if (value === null) return;
    const trimmed = value.trim();
    void run(() => updateAssessment(a.id, { entryDeadline: trimmed ? endOfDayVn(trimmed) : null }));
  }

  if (ctx.error) return <ErrorState message={ctx.error} onRetry={ctx.reload} />;
  if (!ctx.data) return <Skeleton />;
  if (!ctx.data.schoolYearId) return <EmptyState>Chưa có năm học hiện hành.</EmptyState>;

  const totals = progress.data?.totals;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Học kỳ</span>
          <Select value={semester} onChange={(e) => (setSemesterId(e.target.value), setOpen(null))} className="w-auto">
            {ctx.data.semesters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} – {ctx.data!.schoolYearName}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Loại</span>
          <Select value={type} onChange={(e) => setType(e.target.value as AssessmentType | "")} className="w-auto">
            <option value="">Tất cả</option>
            {ASSESSMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {ASSESSMENT_TYPE_NAMES[t]}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Khối</span>
          <Select value={grade} onChange={(e) => setGrade(e.target.value ? Number(e.target.value) : "")} className="w-auto">
            <option value="">Tất cả</option>
            {[10, 11, 12].map((g) => (
              <option key={g} value={g}>
                Khối {g}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {error && <p className={errorClass}>{error}</p>}
      {progress.error && <ErrorState message={progress.error} onRetry={progress.reload} />}

      {totals && (
        <p className="text-sm">
          {totals.assessments} đợt · {totals.classes} lượt lớp · <strong>{totals.complete}</strong> lớp đã nhập đủ ·{" "}
          <strong>{totals.published}</strong> lớp đã công bố
        </p>
      )}

      {/* Bước 53: lớp–môn còn thiếu cột thường xuyên theo TT22 (chỉ cảnh báo). */}
      {(progress.data?.regularGaps.length ?? 0) > 0 && (
        <details className="rounded-xl border border-warning/35 bg-warning-soft p-3">
          <summary className="cursor-pointer text-sm font-medium text-warning">
            {progress.data!.regularGaps.length} lớp–môn còn thiếu cột thường xuyên theo TT22
          </summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
            {progress.data!.regularGaps.map((r) => (
              <li key={`${r.classId}:${r.subjectId}`}>
                Lớp {r.className} – {r.text} (đang có {r.present}/{r.required})
              </li>
            ))}
          </ul>
        </details>
      )}

      {(cancelled.data?.length ?? 0) > 0 && (
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">Đợt đã huỷ ({cancelled.data!.length}): không tính điểm trung bình, tiến độ</summary>
          <ul className="mt-2 space-y-2">
            {cancelled.data!.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-mono line-through">{a.code}</span>
                <span>{a.subjectName}</span>
                <CancelledBadge assessment={a} />
                {a.cancelledByName && <span className="text-muted">bởi {a.cancelledByName}</span>}
                <RestoreAssessmentButton assessment={a} onDone={() => (progress.reload(), cancelled.reload())} onError={setError} />
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="space-y-4">
        {progress.data?.assessments.map((a) => (
          <section key={a.id} className="space-y-2 rounded-xl border border-border p-3" aria-label={a.code}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="font-mono font-semibold">{a.code}</span>
              <span>
                {ASSESSMENT_TYPE_NAMES[a.type]} · {a.subjectName} · {formatDate(a.testDate)}
              </span>
              <span className="text-muted">Người tạo: {a.createdByName}</span>
              <span>Hạn nhập: {a.entryDeadline ? formatDateTime(a.entryDeadline) : "không có"}</span>
              <Button variant="secondary" size="sm" onClick={() => onDeadline(a)}>
                Đặt hạn
              </Button>
              <CancelAssessmentButton
                assessment={a}
                onDone={() => (progress.reload(), cancelled.reload())}
                onError={setError}
              />
              {a.classes.every((c) => c.entered === 0 && c.status === "DRAFT") && (
                <Button
                  
                  variant="secondary" size="sm"
                  onClick={async () => (await ask(`Xoá đợt ${a.code}?`)) && void run(() => deleteAssessment(a.id))}
                >
                  Xoá
                </Button>
              )}
            </div>
            {a.description && <p className="text-sm text-muted">{a.description}</p>}
            <Table>
              <thead className="border-b border-border">
                <tr>
                  <th className="py-1 pr-3">Lớp</th>
                  <th className="py-1 pr-3">Giáo viên</th>
                  <th className="py-1 pr-3">Đã nhập</th>
                  <th className="py-1 pr-3">Trạng thái</th>
                  <th className="py-1">Bảng điểm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {a.classes.map((c) => {
                  const full = c.students > 0 && c.entered >= c.students;
                  const isOpen = open?.assessmentId === a.id && open.classId === c.classId;
                  return (
                    <tr key={c.classId}>
                      <td className="py-1 pr-3 font-medium">{c.className}</td>
                      <td className="py-1 pr-3">{c.teacherName ?? <span className="text-warning">Chưa phân công</span>}</td>
                      <td className={`py-1 pr-3 ${full ? "text-success " : ""}`}>
                        {c.entered}/{c.students}
                      </td>
                      <td className="py-1 pr-3">{ASSESSMENT_CLASS_STATUS_NAMES[c.status]}</td>
                      <td className="py-1">
                        <Button
                          
                          variant="secondary" size="sm"
                          onClick={() => setOpen(isOpen ? null : { assessmentId: a.id, classId: c.classId })}
                        >
                          {isOpen ? "Đóng" : "Xem"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            {open?.assessmentId === a.id && (
              <SheetPanel key={`${open.assessmentId}:${open.classId}`} {...open} onChanged={progress.reload} />
            )}
          </section>
        ))}
        {progress.data?.assessments.length === 0 && <EmptyState>Chưa có đợt thi nào trong học kỳ này.</EmptyState>}
      </div>

      <form onSubmit={onCreate} className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
        <span className="w-full text-sm font-medium">Tạo đợt giữa kỳ/cuối kỳ dùng chung cho cả khối (áp cho mọi lớp của khối)</span>
        <label className="space-y-1 text-sm">
          <span>Loại</span>
          <Select name="type" className="w-auto">
            <option value="GIUA_KY">Giữa kỳ</option>
            <option value="CUOI_KY">Cuối kỳ</option>
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Khối</span>
          <Select name="gradeLevel" className="w-auto">
            {[10, 11, 12].map((g) => (
              <option key={g} value={g}>
                Khối {g}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Môn</span>
          <Select name="subjectId" required className="w-auto">
            {ctx.data.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Ngày thi</span>
          <DateInput name="testDate" required className="w-auto" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Hạn nhập điểm (tuỳ chọn)</span>
          <DateInput name="deadline" className="w-auto" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Mã đợt (để trống = tự sinh)</span>
          <Input name="code" maxLength={40} placeholder="GK-2026-HK1-TOAN-K10" className="w-56 uppercase" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Mô tả (tuỳ chọn)</span>
          <Input name="description" maxLength={500} className="w-64" />
        </label>
        <Button type="submit" >
          Tạo đợt thi
        </Button>
      </form>
    </div>
  );
}
