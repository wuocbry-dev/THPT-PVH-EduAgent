"use client";

import type { AccountSlipDto, UserDto } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { Button, Dialog, errorClass } from "@/shared/ui";
import { completeProfile } from "../api/users-api";
import { StudentFields, studentFromForm, TeacherFields, teacherFromForm, type ProfileOptions } from "./profile-fields";

// Bước 48 – "Bổ sung hồ sơ" cho tài khoản có vai trò Giáo viên/Học sinh mà thiếu hồ sơ (tạo trước khi có luật hồ sơ + tài khoản).
export function CompleteProfileDialog({
  user,
  options,
  onClose,
  onDone,
}: {
  user: UserDto;
  options: ProfileOptions;
  onClose: () => void;
  onDone: (slip: AccountSlipDto | null) => void;
}) {
  const kind = user.missingProfile ?? "TEACHER";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      const result = await completeProfile(
        user.id,
        kind === "TEACHER" ? { kind, ...teacherFromForm(form) } : { kind, ...studentFromForm(form) },
      );
      onDone(result.slip);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Bổ sung hồ sơ ${kind === "TEACHER" ? "giáo viên" : "học sinh"}: ${user.fullName}`}
      description={
        kind === "TEACHER"
          ? "Có hồ sơ thì người này hiện trong danh sách chọn chủ nhiệm, phân công, giao việc cho tổ. "
            + (user.status === "PENDING" ? "Tài khoản còn chờ kích hoạt nên sẽ nhận phiếu mã mới." : "Tài khoản đã kích hoạt, không cấp lại mã.")
          : "Học sinh được xếp vào lớp đã chọn (năm học hiện hành). "
            + (user.status === "PENDING" ? "Tài khoản còn chờ kích hoạt nên sẽ nhận phiếu mã mới." : "Tài khoản đã kích hoạt, không cấp lại mã.")
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Huỷ
          </Button>
          <Button type="submit" form="complete-profile-form" disabled={pending}>
            {pending ? "Đang lưu…" : "Lưu hồ sơ"}
          </Button>
        </>
      }
    >
      <form id="complete-profile-form" onSubmit={submit} className="space-y-3">
        {error && <p className={errorClass}>{error}</p>}
        {kind === "TEACHER" ? <TeacherFields options={options} /> : <StudentFields options={options} />}
      </form>
    </Dialog>
  );
}
