"use client";

import type { ClassDto, DepartmentDto, Gender } from "@pvh/shared";
import { DateInput, Field, Input, Select } from "@/shared/ui";

export interface ProfileOptions {
  departments: DepartmentDto[];
  classes: ClassDto[];
}

// Ô hồ sơ giáo viên (bước 48): mã, tổ, lớp chủ nhiệm tuỳ chọn (chỉ lớp chưa có chủ nhiệm). Đọc qua FormData:
// teacherCode, departmentId, homeroomClassId.
export function TeacherFields({ options }: { options: ProfileOptions }) {
  const free = options.classes.filter((c) => !c.homeroomTeacherId);
  return (
    <fieldset className="space-y-3 rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium">Hồ sơ giáo viên</legend>
      <Field label="Mã giáo viên" required hint="Dùng để đăng nhập và in trên phiếu; 3–20 ký tự: chữ, số, dấu . _ -">
        {(p) => <Input {...p} name="teacherCode" required maxLength={20} autoComplete="off" />}
      </Field>
      <Field label="Tổ chuyên môn" required hint={options.departments.length === 0 ? "Chưa có tổ nào: tạo tổ ở Học vụ trước." : undefined}>
        {(p) => (
          <Select {...p} name="departmentId" required defaultValue="">
            <option value="" disabled>
              Chọn tổ…
            </option>
            {options.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Lớp chủ nhiệm (tuỳ chọn)" hint="Chỉ hiện lớp năm học hiện hành chưa có giáo viên chủ nhiệm.">
        {(p) => (
          <Select {...p} name="homeroomClassId" defaultValue="">
            <option value="">Không chủ nhiệm</option>
            {free.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </fieldset>
  );
}

export function teacherFromForm(form: FormData) {
  return {
    code: String(form.get("teacherCode") ?? "").trim(),
    departmentId: String(form.get("departmentId") ?? ""),
    homeroomClassId: String(form.get("homeroomClassId") ?? "") || null,
  };
}

// Ô hồ sơ học sinh khi bổ sung hồ sơ: mã, lớp năm hiện hành, ngày sinh, giới tính.
export function StudentFields({ options }: { options: ProfileOptions }) {
  return (
    <fieldset className="space-y-3 rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium">Hồ sơ học sinh</legend>
      <Field label="Mã học sinh" required>
        {(p) => <Input {...p} name="studentCode" required maxLength={20} autoComplete="off" />}
      </Field>
      <Field label="Lớp (năm học hiện hành)" required>
        {(p) => (
          <Select {...p} name="classId" required defaultValue="">
            <option value="" disabled>
              Chọn lớp…
            </option>
            {options.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Ngày sinh">{(p) => <DateInput {...p} name="birthDate" />}</Field>
      <Field label="Giới tính">
        {(p) => (
          <Select {...p} name="gender" defaultValue="">
            <option value="">Chưa ghi</option>
            <option value="MALE">Nam</option>
            <option value="FEMALE">Nữ</option>
          </Select>
        )}
      </Field>
    </fieldset>
  );
}

export function studentFromForm(form: FormData) {
  return {
    code: String(form.get("studentCode") ?? "").trim(),
    classId: String(form.get("classId") ?? ""),
    birthDate: String(form.get("birthDate") ?? "") || null,
    gender: (String(form.get("gender") ?? "") || null) as Gender | null,
  };
}
