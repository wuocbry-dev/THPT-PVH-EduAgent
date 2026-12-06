"use client";

import { SCORE_SCOPE_HINT } from "@pvh/shared";
import { useState } from "react";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  cancelAdjustment,
  downloadGradebook,
  getGradebook,
  getScoreContext,
  listAdjustments,
} from "../api/scores-api";
import { AdjustmentForm, type AdjustmentTarget } from "./adjustment-form";
import { AdjustmentList } from "./adjustment-list";
import { GradebookTable } from "./score-views";
import { PastYearNote, YearPicker } from "./year-picker";
import { Button, EmptyState, errorClass, Select, Skeleton, ErrorState } from "@/shared/ui";

// Loader nhận khoá dạng chuỗi (ổn định cho useData); khoá rỗng = chưa chọn.
const loadGradebook = (key: string) => {
  if (!key) return Promise.resolve(null);
  const [classId, subjectId, semesterId] = key.split(":") as [string, string, string];
  return getGradebook({ classId, subjectId, semesterId });
};

// Cổng giáo viên: sổ điểm các lớp–môn mình dạy (kèm ĐTB, đề nghị điều chỉnh điểm đã khoá) và các đề nghị điều chỉnh của
// mình. Bảng điểm lớp chủ nhiệm nằm ở trang Lớp chủ nhiệm (HomeroomScoreBoard).
export function TeacherGradebook() {
  const [yearId, setYearId] = useState("");
  const ctx = useData(getScoreContext, yearId);
  const [semesterId, setSemesterId] = useState<string | null>(null);
  const [pair, setPair] = useState("");
  const [target, setTarget] = useState<AdjustmentTarget | null>(null);
  const [error, setError] = useState<string | null>(null);

  const semester = semesterId ?? ctx.data?.currentSemesterId ?? "";
  const pairs = (ctx.data?.pairs ?? []).filter((p) => p.semesterId === null || p.semesterId === semester);
  const gradebook = useData(loadGradebook, pair && semester ? `${pair}:${semester}` : "");
  const mine = useData(listAdjustments, "");

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (ctx.error) return <ErrorState message={ctx.error} onRetry={ctx.reload} />;
  if (!ctx.data) return <Skeleton />;
  if (!ctx.data.schoolYearId) return <EmptyState>Chưa có năm học hiện hành.</EmptyState>;
  const { semesters } = ctx.data;

  return (
    <div className="space-y-8">
      {error && <p className={errorClass}>{error}</p>}

      <section className="space-y-3" aria-labelledby="so-diem-lop-day">
        <h2 id="so-diem-lop-day" className="text-xl font-semibold">
          Sổ điểm lớp tôi dạy
        </h2>
        <PastYearNote closed={ctx.data.yearClosed} yearName={ctx.data.schoolYearName} />
        <div className="flex flex-wrap items-end gap-3">
          <YearPicker years={ctx.data.years} value={yearId} onChange={(y) => (setYearId(y), setSemesterId(null), setPair(""), setTarget(null))} />
          <label className="space-y-1 text-sm">
            <span>Học kỳ</span>
            <Select value={semester} onChange={(e) => (setSemesterId(e.target.value), setPair(""), setTarget(null))} className="w-auto">
              {semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} – {ctx.data!.schoolYearName}
                </option>
              ))}
            </Select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Lớp – môn</span>
            <Select value={pair} onChange={(e) => (setPair(e.target.value), setTarget(null))} className="w-auto">
              <option value="">— Chọn —</option>
              {pairs.map((p) => (
                <option key={`${p.classId}:${p.subjectId}`} value={`${p.classId}:${p.subjectId}`}>
                  {p.className} – {p.subjectName}
                </option>
              ))}
            </Select>
          </label>
          {gradebook.data && (
            <Button
              
              variant="secondary" size="sm"
              onClick={() => void run(() => downloadGradebook({ classId: gradebook.data!.classId, subjectId: gradebook.data!.subjectId, semesterId: semester }))}
            >
              Xuất Excel
            </Button>
          )}
        </div>
        <p className="text-sm text-muted">{SCORE_SCOPE_HINT}</p>
        {pairs.length === 0 && <EmptyState>Bạn chưa được phân công lớp–môn nào trong học kỳ này.</EmptyState>}
        {gradebook.error && <ErrorState message={gradebook.error} onRetry={gradebook.reload} />}
        {gradebook.data && (
          <>
            {gradebook.data.canRequestAdjustment && (
              <p className="text-sm">
                Một số đợt đã quá hạn nhập hoặc học kỳ đã khoá sổ: bấm vào ô điểm của đợt đó để gửi <strong>đề nghị điều chỉnh</strong> cho
                Ban giám hiệu duyệt.
              </p>
            )}
            <GradebookTable
              g={gradebook.data}
              onCell={gradebook.data.view === "TEACHER" ? (row, columnIndex) => setTarget({ gradebook: gradebook.data!, row, columnIndex }) : undefined}
            />
            {target && (
              <AdjustmentForm
                target={target}
                onCancel={() => setTarget(null)}
                onDone={() => {
                  setTarget(null);
                  gradebook.reload();
                  mine.reload();
                }}
              />
            )}
          </>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="de-nghi-cua-toi">
        <h2 id="de-nghi-cua-toi" className="text-xl font-semibold">
          Đề nghị điều chỉnh của tôi
        </h2>
        {mine.error && <ErrorState message={mine.error} onRetry={mine.reload} />}
        {mine.data && (
          <AdjustmentList
            items={mine.data}
            actions={(a) =>
              a.status === "PENDING" ? (
                <Button
                  
                  variant="secondary" size="sm"
                  onClick={() =>
                    void run(async () => {
                      await cancelAdjustment(a.id);
                      mine.reload();
                      gradebook.reload();
                    })
                  }
                >
                  Rút lại đề nghị
                </Button>
              ) : null
            }
          />
        )}
      </section>
    </div>
  );
}
