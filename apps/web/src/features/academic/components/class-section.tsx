"use client";

import { CLASS_SESSION_NAMES, CLASS_SESSIONS, HOMEROOM_MISSING_FILTER, HOMEROOM_PROBLEM_CONSEQUENCE, type ClassSessions } from "@pvh/shared";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  createClass,
  deleteClass,
  listClasses,
  listGrades,
  listSchoolYears,
  setSessionsBulk,
  listTeachers,
  updateClass,
} from "../api/academic-api";
import { ClassStudents } from "./class-students";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, Checkbox, errorClass, ErrorState, Input, Select, Table, useConfirm, usePrompt } from "@/shared/ui";

export function ClassSection() {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const years = useData(listSchoolYears, undefined);
  const grades = useData(listGrades, undefined);
  const teachers = useData(listTeachers, undefined);
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const yearId = selectedYear ?? years.data?.find((y) => y.isCurrent)?.id ?? "";
  const classes = useData(listClasses, yearId);
  // Bước 52: `?chu-nhiem=thieu` (ô "lớp chưa có chủ nhiệm hoạt động" ở tổng quan BGH) lọc sẵn các lớp đó.
  const params = useSearchParams();
  const [onlyMissing, setOnlyMissing] = useState(() => params.get("chu-nhiem") === HOMEROOM_MISSING_FILTER);
  const missing = classes.data?.filter((c) => c.homeroomProblem) ?? [];
  const shown = onlyMissing ? missing : (classes.data ?? []);
  const [openClass, setOpenClass] = useState<string | null>(null);
  const opened = classes.data?.find((c) => c.id === openClass) ?? null;
  const studentsRef = useRef<HTMLElement>(null);
  // Mở danh sách học sinh thì cuộn tới khung đó.
  useEffect(() => {
    if (openClass) studentsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [openClass]);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      classes.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      await createClass({
        name: String(data.get("name")).trim(),
        gradeLevel: Number(data.get("gradeLevel")),
        subjectCombo: String(data.get("subjectCombo")).trim() || null,
        homeroomTeacherId: String(data.get("homeroomTeacherId")) || null,
      });
      form.reset();
    });
  }


  return (
    <section className="space-y-4" aria-label="Lớp học">
      {error && <p className={errorClass}>{error}</p>}
      {years.error && <ErrorState message={years.error} onRetry={years.reload} />}
      {classes.error && <ErrorState message={classes.error} onRetry={classes.reload} />}

      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span>Năm học</span>
        <Select value={yearId} onChange={(e) => setSelectedYear(e.target.value)} className="w-auto">
          {years.data?.map((y) => (
            <option key={y.id} value={y.id}>
              {y.name}
              {y.isCurrent ? " (hiện hành)" : ""}
            </option>
          ))}
        </Select>
      </label>

      {missing.length > 0 && (
        <Alert tone="warning">
          {missing.length} lớp chưa có chủ nhiệm hoạt động ({missing.map((c) => c.name).join(", ")}): {HOMEROOM_PROBLEM_CONSEQUENCE}. Chọn chủ nhiệm mới ở cột
          Chủ nhiệm.
        </Alert>
      )}
      {(missing.length > 0 || onlyMissing) && (
        <Checkbox label="Chỉ hiện lớp chưa có chủ nhiệm hoạt động" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
      )}

      <Table>
        <thead className="border-b border-border">
          <tr>
            <th className="py-2 pr-4">Lớp</th>
            <th className="py-2 pr-4">Khối</th>
            <th className="py-2 pr-4">Tổ hợp môn</th>
            <th className="py-2 pr-4">Chủ nhiệm</th>
            <th className="py-2 pr-4">Sĩ số (đang học)</th>
            <th className="py-2 pr-4">Buổi học</th>
            <th className="py-2">Thao tác</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {shown.map((c) => (
            <tr key={c.id} className="align-top">
              <td className="py-2 pr-4 font-medium">{c.name}</td>
              <td className="py-2 pr-4">{c.gradeLevel}</td>
              <td className="py-2 pr-4">{c.subjectCombo ?? ""}</td>
              <td className="py-2 pr-4">
                <Select
                  aria-label={`Chủ nhiệm lớp ${c.name}`}
                  value={c.homeroomTeacherId ?? ""}
                  onChange={(e) => run(() => updateClass(c.id, { homeroomTeacherId: e.target.value || null }))}
                  className="w-48"
                >
                  <option value="">— Chưa có —</option>
                  {c.homeroomTeacherId && !teachers.data?.some((t) => t.userId === c.homeroomTeacherId) && (
                    <option value={c.homeroomTeacherId}>{c.homeroomTeacherName ?? "Giáo viên"} (không hoạt động)</option>
                  )}
                  {teachers.data?.map((t) => (
                    <option key={t.userId} value={t.userId}>
                      {t.fullName} ({t.teacherCode})
                    </option>
                  ))}
                </Select>
                {c.homeroomProblemText && (
                  <Badge tone="warning" className="mt-1">
                    {c.homeroomProblemText}
                  </Badge>
                )}
              </td>
              <td className="py-2 pr-4">{c.studentCount}</td>
              <td className="py-2 pr-4">
                <Select
                  aria-label={`Buổi học lớp ${c.name}`}
                  value={c.sessions}
                  onChange={(e) => run(() => updateClass(c.id, { sessions: e.target.value as ClassSessions }))}
                  className="w-40"
                >
                  {CLASS_SESSIONS.map((x) => (
                    <option key={x} value={x}>
                      {CLASS_SESSION_NAMES[x]}
                    </option>
                  ))}
                </Select>
              </td>
              <td className="py-2">
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setOpenClass(openClass === c.id ? null : c.id)}>
                    {openClass === c.id ? "Ẩn học sinh" : "Xem học sinh"}
                  </Button>
                  <Button
                    
                    variant="secondary" size="sm"
                    onClick={async () => {
                      const name = await promptFor({ title: "Đổi tên lớp", label: "Tên lớp mới", defaultValue: c.name, required: true, confirmLabel: "Lưu" });
                      if (name && name !== c.name) void run(() => updateClass(c.id, { name }));
                    }}
                  >
                    Đổi tên
                  </Button>
                  <Button
                    
                    variant="secondary" size="sm"
                    onClick={async () => (await ask(`Xóa lớp ${c.name}?`)) && run(() => deleteClass(c.id))}
                  >
                    Xóa
                  </Button>
                </div>
              </td>
            </tr>
          ))}
          {classes.data && shown.length === 0 && (
            <tr>
              <td colSpan={7} className="py-4 text-muted">
                {onlyMissing ? "Mọi lớp đều có chủ nhiệm hoạt động." : "Năm học này chưa có lớp."}
              </td>
            </tr>
          )}
        </tbody>
      </Table>

      {/* Học sinh của lớp đang mở: khung riêng dưới bảng lớp (trên điện thoại không bị cuộn ngang theo bảng lớp). */}
      {opened && (
        <section ref={studentsRef} className="scroll-mt-20 space-y-2" aria-label={`Học sinh lớp ${opened.name}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-navy">Học sinh lớp {opened.name}</h2>
            <Button variant="ghost" size="sm" onClick={() => setOpenClass(null)}>
              Đóng
            </Button>
          </div>
          <ClassStudents
            key={opened.id}
            classId={opened.id}
            classes={classes.data ?? []}
            onChanged={classes.reload}
            editable={!!years.data?.find((y) => y.id === opened.schoolYearId)?.isCurrent}
          />
        </section>
      )}

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const grade = Number(data.get("grade"));
          if (await ask(`Đặt buổi học của mọi lớp khối ${grade} trong năm học đang chọn?`)) {
            void run(() => setSessionsBulk({ schoolYearId: yearId || undefined, gradeLevel: grade, sessions: String(data.get("sessions")) }));
          }
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="space-y-1 text-sm">
          <span>Chỉnh buổi học hàng loạt: khối</span>
          <Select name="grade" className="w-auto">
            {[10, 11, 12].map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>học</span>
          <Select name="sessions" defaultValue="BOTH" className="w-auto">
            {CLASS_SESSIONS.map((x) => (
              <option key={x} value={x}>
                {CLASS_SESSION_NAMES[x]}
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit" variant="secondary">
          Áp dụng cho cả khối
        </Button>
      </form>

      <form onSubmit={onAdd} className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span>Tên lớp</span>
          <Input name="name" required maxLength={20} placeholder="10A1" className="w-28" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Khối</span>
          <Select name="gradeLevel" className="w-auto">
            {grades.data?.map((g) => (
              <option key={g.id} value={g.level}>
                {g.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Tổ hợp môn (tuỳ chọn)</span>
          <Input name="subjectCombo" maxLength={100} className="w-48" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Chủ nhiệm (tuỳ chọn)</span>
          <Select name="homeroomTeacherId" className="w-48">
            <option value="">— Chưa có —</option>
            {teachers.data?.map((t) => (
              <option key={t.userId} value={t.userId}>
                {t.fullName} ({t.teacherCode})
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit" >
          Thêm lớp (năm hiện hành)
        </Button>
      </form>
    </section>
  );
}
