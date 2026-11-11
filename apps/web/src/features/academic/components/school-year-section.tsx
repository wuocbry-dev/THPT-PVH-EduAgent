"use client";

import { useState, type FormEvent } from "react";
import {
  createSchoolYear,
  createSemester,
  deleteSchoolYear,
  deleteSemester,
  listSchoolYears,
  listSemesters,
  updateSchoolYear,
} from "../api/academic-api";
import { errorText, useData } from "@/shared/lib/use-data";
import { Button, DateInput, errorClass, ErrorState, Input, Select, Table, useConfirm } from "@/shared/ui";

const fmt = (iso: string) => iso.split("-").reverse().join("/");

// Chưa có năm học nào thì không gọi API (tránh 400 khi thiếu schoolYearId).
const loadSemesters = (schoolYearId: string) => (schoolYearId ? listSemesters(schoolYearId) : Promise.resolve([]));

export function SchoolYearSection() {
  const ask = useConfirm();
  const years = useData(listSchoolYears, undefined);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeId = selected ?? years.data?.find((y) => y.isCurrent)?.id ?? years.data?.[0]?.id ?? "";
  const semesters = useData(loadSemesters, activeId);

  async function run(action: () => Promise<unknown>, after: () => void = years.reload) {
    setError(null);
    try {
      await action();
      after();
    } catch (err) {
      setError(errorText(err));
    }
  }

  function onAddYear(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      await createSchoolYear({
        name: String(data.get("name")).trim(),
        startDate: String(data.get("startDate")),
        endDate: String(data.get("endDate")),
      });
      form.reset();
    });
  }

  function onAddSemester(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      await createSemester({
        schoolYearId: activeId,
        number: Number(data.get("number")),
        startDate: String(data.get("startDate")),
        endDate: String(data.get("endDate")),
      });
      form.reset();
    }, semesters.reload);
  }

  const taken = new Set(semesters.data?.map((s) => s.number));

  return (
    <section className="space-y-6" aria-label="Năm học và học kỳ">
      {error && <p className={errorClass}>{error}</p>}
      {years.error && <ErrorState message={years.error} onRetry={years.reload} />}
      {semesters.error && <ErrorState message={semesters.error} onRetry={semesters.reload} />}

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Năm học</h2>
        <Table>
          <thead className="border-b border-border">
            <tr>
              <th className="py-2 pr-4">Năm học</th>
              <th className="py-2 pr-4">Bắt đầu</th>
              <th className="py-2 pr-4">Kết thúc</th>
              <th className="py-2 pr-4">Hiện hành</th>
              <th className="py-2">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {years.data?.map((y) => (
              <tr key={y.id} className={y.id === activeId ? "bg-surface-muted" : ""}>
                <td className="py-2 pr-4 font-medium">{y.name}</td>
                <td className="py-2 pr-4">{fmt(y.startDate)}</td>
                <td className="py-2 pr-4">{fmt(y.endDate)}</td>
                <td className="py-2 pr-4">{y.isCurrent ? "Có" : ""}</td>
                <td className="py-2"><div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setSelected(y.id)}>
                    Xem học kỳ
                  </Button>
                  {!y.isCurrent && (
                    <>
                      <Button
                        
                        variant="secondary" size="sm"
                        onClick={() => run(() => updateSchoolYear(y.id, { isCurrent: true }))}
                      >
                        Đặt làm hiện hành
                      </Button>
                      <Button
                        
                        variant="secondary" size="sm"
                        onClick={async () => (await ask(`Xóa năm học ${y.name}?`)) && run(() => deleteSchoolYear(y.id))}
                      >
                        Xóa
                      </Button>
                    </>
                  )}
                </div></td>
              </tr>
            ))}
          </tbody>
        </Table>
        <form onSubmit={onAddYear} className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span>Tên (vd. 2027-2028)</span>
            <Input name="name" required pattern="\d{4}-\d{4}" className="w-40" />
          </label>
          <label className="space-y-1 text-sm">
            <span>Bắt đầu</span>
            <DateInput name="startDate" required className="w-auto" />
          </label>
          <label className="space-y-1 text-sm">
            <span>Kết thúc</span>
            <DateInput name="endDate" required className="w-auto" />
          </label>
          <Button type="submit" >
            Thêm năm học
          </Button>
        </form>
      </div>

      {activeId && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Học kỳ của năm {years.data?.find((y) => y.id === activeId)?.name}</h2>
          <ul className="space-y-1 text-sm">
            {semesters.data?.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3">
                <span className="font-medium">{s.name}</span>
                <span>
                  {fmt(s.startDate)} – {fmt(s.endDate)}
                </span>
                <Button
                  
                  variant="ghost"
                  onClick={async () => (await ask(`Xóa ${s.name}?`)) && run(() => deleteSemester(s.id), semesters.reload)}
                >
                  Xóa
                </Button>
              </li>
            ))}
            {semesters.data?.length === 0 && <li className="text-muted">Chưa có học kỳ.</li>}
          </ul>
          {taken.size < 2 && (
            <form onSubmit={onAddSemester} className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-sm">
                <span>Học kỳ</span>
                <Select name="number" className="w-auto">
                  {[1, 2]
                    .filter((n) => !taken.has(n))
                    .map((n) => (
                      <option key={n} value={n}>
                        Học kỳ {n === 1 ? "I" : "II"}
                      </option>
                    ))}
                </Select>
              </label>
              <label className="space-y-1 text-sm">
                <span>Bắt đầu</span>
                <DateInput name="startDate" required className="w-auto" />
              </label>
              <label className="space-y-1 text-sm">
                <span>Kết thúc</span>
                <DateInput name="endDate" required className="w-auto" />
              </label>
              <Button type="submit" >
                Thêm học kỳ
              </Button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
