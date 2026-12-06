"use client";

import { ASSESSMENT_CLASS_STATUS_NAMES, ASSESSMENT_TYPE_NAMES, SCORE_SCOPE_HINT, type AssessmentDto, type ScoreTeachingPairDto } from "@pvh/shared";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { formatDate, vnToday } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { createAssessment, deleteAssessment, getScoreContext, listAssessments } from "../api/scores-api";
import { CancelAssessmentButton, CancelledBadge } from "./cancel-assessment";
import { SheetPanel } from "./sheet-panel";
import { UNSAVED_MESSAGE } from "./use-unsaved-warning";
import { Button, DateInput, EmptyState, errorClass, ErrorState, Input, Select, Skeleton, Table, useConfirm } from "@/shared/ui";
const pairKey = (p: { classId: string; subjectId: string }) => `${p.classId}:${p.subjectId}`;
const loadAssessments = (key: string) => {
  const [semesterId, classId, subjectId] = key.split(":");
  return listAssessments({ semesterId, classId, subjectId });
};

// Cổng giáo viên: đợt kiểm tra theo lớp–môn mình dạy, tạo đợt thường xuyên, nhập điểm trên lưới hoặc từ Excel, công bố.
export function TeacherScores() {
  const ask = useConfirm();
  const ctx = useData(getScoreContext, undefined);
  const [semesterId, setSemesterId] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null); // id đợt đang mở bảng điểm
  const [error, setError] = useState<string | null>(null);
  const dirty = useRef(false);
  const onDirtyChange = useCallback((d: boolean) => {
    dirty.current = d;
  }, []);

  const semester = semesterId ?? ctx.data?.currentSemesterId ?? "";
  const pairs = (ctx.data?.pairs ?? []).filter((p) => p.semesterId === null || p.semesterId === semester);
  const pair: ScoreTeachingPairDto | undefined = pairs.find((p) => pairKey(p) === pick) ?? pairs[0];
  const assessments = useData(loadAssessments, pair ? `${semester}:${pair.classId}:${pair.subjectId}` : "");

  // Đổi lựa chọn khi lưới còn điểm chưa lưu thì hỏi lại.
  const guard = (fn: () => void) => async () => {
    if (dirty.current && !(await ask(UNSAVED_MESSAGE))) return;
    dirty.current = false;
    fn();
  };

  async function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pair) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    setError(null);
    try {
      const created = await createAssessment({
        type: "THUONG_XUYEN",
        semesterId: semester,
        subjectId: pair.subjectId,
        classId: pair.classId,
        testDate: String(data.get("testDate")),
        description: String(data.get("description")).trim() || undefined,
      });
      form.reset();
      assessments.reload();
      setOpen(created.id);
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function onDelete(a: AssessmentDto) {
    if (!(await ask(`Xoá đợt ${a.code}? Chỉ xoá được đợt chưa có điểm.`))) return;
    try {
      await deleteAssessment(a.id);
      if (open === a.id) setOpen(null);
      assessments.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (ctx.error) return <ErrorState message={ctx.error} onRetry={ctx.reload} />;
  if (!ctx.data) return <Skeleton />;
  if (!ctx.data.schoolYearId) return <EmptyState>Chưa có năm học hiện hành.</EmptyState>;

  const list = assessments.data ?? [];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Học kỳ</span>
          <Select
            value={semester}
            onChange={(e) => guard(() => (setSemesterId(e.target.value), setOpen(null)))()}
            className="w-auto"
          >
            {ctx.data.semesters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} – {ctx.data!.schoolYearName}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Lớp – môn</span>
          <Select
            value={pair ? pairKey(pair) : ""}
            onChange={(e) => guard(() => (setPick(e.target.value), setOpen(null)))()}
            className="w-auto"
            disabled={pairs.length === 0}
          >
            {pairs.map((p) => (
              <option key={pairKey(p)} value={pairKey(p)}>
                {p.className} – {p.subjectName}
              </option>
            ))}
          </Select>
        </label>
      </div>

      <p className="text-sm text-muted">{SCORE_SCOPE_HINT}</p>
      {pairs.length === 0 && (
        <EmptyState>Học kỳ này bạn chưa được phân công môn nào. Liên hệ Ban giám hiệu nếu cần.</EmptyState>
      )}
      {error && <p className={errorClass}>{error}</p>}
      {assessments.error && <ErrorState message={assessments.error} onRetry={assessments.reload} />}

      {pair && (
        <>
          <section className="space-y-2" aria-label="Đợt kiểm tra">
            <h2 className="text-lg font-semibold">
              Đợt kiểm tra lớp {pair.className} – {pair.subjectName}
            </h2>
            <Table stickyFirstColumn>
              <thead className="border-b border-border">
                <tr>
                  <th className="py-2 pr-3">Mã đợt</th>
                  <th className="py-2 pr-3">Loại</th>
                  <th className="py-2 pr-3">Ngày</th>
                  <th className="py-2 pr-3">Đã nhập</th>
                  <th className="py-2 pr-3">Trạng thái</th>
                  <th className="py-2">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {list.map((a) => {
                  const c = a.classes.find((x) => x.classId === pair.classId);
                  const own = a.type === "THUONG_XUYEN";
                  return (
                    <tr key={a.id} className={open === a.id ? "bg-surface-muted" : ""}>
                      <td className="py-2 pr-3">
                        <span className={`font-mono ${a.status === "CANCELLED" ? "line-through" : ""}`}>{a.code}</span> <CancelledBadge assessment={a} />
                      </td>
                      <td className="py-2 pr-3">{ASSESSMENT_TYPE_NAMES[a.type]}</td>
                      <td className="py-2 pr-3">{formatDate(a.testDate)}</td>
                      <td className="py-2 pr-3">
                        {c ? `${c.entered}/${c.students}` : ""}
                      </td>
                      <td className="py-2 pr-3">{c ? ASSESSMENT_CLASS_STATUS_NAMES[c.status] : ""}</td>
                      <td className="py-2"><div className="flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" onClick={guard(() => setOpen(open === a.id ? null : a.id))}>
                          {open === a.id ? "Đóng" : "Nhập điểm"}
                        </Button>
                        {own && c?.entered === 0 && c.status === "DRAFT" && (
                          <Button variant="secondary" size="sm" onClick={() => onDelete(a)}>
                            Xoá
                          </Button>
                        )}
                        {own && a.status === "ACTIVE" && a.classes.every((x) => x.status === "DRAFT") && (
                          <CancelAssessmentButton assessment={a} onDone={() => assessments.reload()} onError={setError} />
                        )}
                      </div></td>
                    </tr>
                  );
                })}
                {assessments.data && list.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-4 text-muted">
                      Chưa có đợt kiểm tra nào. Tạo đợt thường xuyên bên dưới; đợt giữa kỳ/cuối kỳ do Ban giám hiệu tạo.
                    </td>
                  </tr>
                )}
              </tbody>
            </Table>
          </section>

          {open && list.some((a) => a.id === open) && (
            <SheetPanel
              key={`${open}:${pair.classId}`}
              assessmentId={open}
              classId={pair.classId}
              onChanged={assessments.reload}
              onDirtyChange={onDirtyChange}
            />
          )}

          <form onSubmit={onCreate} className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
            <span className="w-full text-sm font-medium">Tạo đợt kiểm tra thường xuyên (mã tự sinh)</span>
            <label className="space-y-1 text-sm">
              <span>Ngày kiểm tra</span>
              <DateInput name="testDate" required defaultValue={vnToday()} className="w-auto" />
            </label>
            <label className="space-y-1 text-sm">
              <span>Mô tả (tuỳ chọn)</span>
              <Input name="description" maxLength={500} placeholder="Kiểm tra 15 phút chương 1" className="w-72" />
            </label>
            <Button type="submit" >
              Tạo đợt
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
