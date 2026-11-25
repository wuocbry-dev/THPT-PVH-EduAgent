"use client";

import { ROSTER_MAX_BYTES, type AccountSlipDto, type Gender, type RosterPreviewDto } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { Button, DateInput, Dialog, errorClass, Field, FileInput, Input, Select, Tabs } from "@/shared/ui";
import { addStudentToClass, confirmRoster, downloadTemplate, previewClassRoster } from "../api/roster-api";
import { RosterPreview } from "./roster-preview";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
type Mode = "one" | "excel";
const MODES: { id: Mode; label: string }[] = [
  { id: "one", label: "Một học sinh" },
  { id: "excel", label: "Từ file Excel" },
];

// Bước 48 – Học vụ → lớp → Thêm học sinh (Quản trị, BGH: academic:manage). Tạo hồ sơ + tài khoản chờ kích hoạt, xếp vào lớp này;
// xong trả phiếu để in. Mã học sinh đã có thì không tạo trùng (dùng Chuyển lớp).
export function AddStudentsDialog({
  classId,
  className,
  onClose,
  onAdded,
}: {
  classId: string;
  className: string;
  onClose: () => void;
  onAdded: (slips: AccountSlipDto[], skipped: number) => void;
}) {
  const [mode, setMode] = useState<Mode>("one");
  const [preview, setPreview] = useState<RosterPreviewDto | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  function addOne(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    void run(async () => {
      const slip = await addStudentToClass(classId, {
        code: text("code"),
        fullName: text("fullName"),
        birthDate: text("birthDate") || null,
        gender: (text("gender") || null) as Gender | null,
        email: text("email") || null,
      });
      onAdded([slip], 0);
    });
  }

  function onPreview(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get("file");
    if (!(file instanceof File) || file.size === 0) return setError("Chưa chọn file Excel (.xlsx)");
    if (file.size > ROSTER_MAX_BYTES) return setError(`File quá lớn (tối đa ${ROSTER_MAX_BYTES / 1024 / 1024} MB)`);
    void run(async () => {
      setPreview(null);
      setPreview(await previewClassRoster(classId, file));
    });
  }

  function onConfirm() {
    if (!preview) return;
    void run(async () => {
      const result = await confirmRoster(preview.previewId);
      setPreview(null);
      onAdded(result.slips, result.skipped);
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`Thêm học sinh vào lớp ${className}`}
      description="Mỗi em có hồ sơ học sinh và tài khoản chờ kích hoạt; xong sẽ hiện phiếu kích hoạt để in. Mã học sinh đã có trong hệ thống sẽ không tạo trùng: em đang ở lớp khác thì dùng Chuyển lớp."
      footer={
        mode === "one" ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Huỷ
            </Button>
            <Button type="submit" form="add-student-form" disabled={pending}>
              {pending ? "Đang thêm…" : "Thêm học sinh"}
            </Button>
          </>
        ) : undefined
      }
    >
      <Tabs label="Cách thêm học sinh" items={MODES} value={mode} onChange={(m) => (setMode(m), setError(null))}>
        <div className="space-y-3 pt-3">
          {error && <p className={errorClass}>{error}</p>}
          {mode === "one" ? (
            <form id="add-student-form" onSubmit={addOne} className="grid gap-3 sm:grid-cols-2">
              <Field label="Mã học sinh" required hint="3–20 ký tự: chữ, số, dấu . _ -">
                {(p) => <Input {...p} name="code" required maxLength={20} autoComplete="off" data-autofocus />}
              </Field>
              <Field label="Họ và tên" required>
                {(p) => <Input {...p} name="fullName" required maxLength={120} autoComplete="off" />}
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
              <Field label="Email do nhà trường cấp" hint="Tuỳ chọn. Có email thì em đăng nhập và tự lấy lại mật khẩu bằng email đó." className="sm:col-span-2">
                {(p) => <Input {...p} name="email" type="email" maxLength={150} autoComplete="off" />}
              </Field>
            </form>
          ) : (
            <div className="space-y-3">
              <form onSubmit={onPreview} className="flex flex-wrap items-end gap-3">
                <FileInput
                  label="File Excel (.xlsx) theo mẫu học sinh"
                  buttonLabel="Chọn file Excel"
                  name="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  required
                  className="min-w-64 flex-1"
                />
                <Button type="submit" disabled={pending}>
                  {pending && !preview ? "Đang đọc file…" : "Xem trước"}
                </Button>
                <Button variant="secondary" onClick={() => downloadTemplate("STUDENT").catch((err) => setError(errorText(err)))}>
                  Tải file mẫu
                </Button>
              </form>
              <p className="text-sm text-muted">
                Cột Lớp không bắt buộc: để trống thì em được xếp vào lớp {className}; dòng ghi lớp khác sẽ báo lỗi.
              </p>
              {preview && <RosterPreview preview={preview} kind="STUDENT" pending={pending} onConfirm={onConfirm} />}
            </div>
          )}
        </div>
      </Tabs>
    </Dialog>
  );
}
