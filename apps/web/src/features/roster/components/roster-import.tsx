"use client";

import { ROSTER_MAX_BYTES, type RosterConfirmDto, type RosterKind, type RosterPreviewDto } from "@pvh/shared";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { Button, FileInput, Select, errorClass, useToast } from "@/shared/ui";
import { confirmRoster, downloadTemplate, previewRoster } from "../api/roster-api";
import { RosterPreview } from "./roster-preview";
import { SlipResult } from "./slip-result";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Thứ tự chuẩn bị dữ liệu đầu năm (bước 48).
function ImportGuide() {
  const base = usePortalBase();
  const link = "font-medium text-primary underline-offset-2 hover:underline";
  return (
    <ol className="max-w-3xl list-decimal space-y-1 rounded-2xl border border-border bg-surface-muted p-4 pl-8 text-sm">
      <li>
        Tạo năm học, lớp, tổ chuyên môn ở{" "}
        <Link href={`${base}/hoc-vu`} className={link}>
          Học vụ
        </Link>
        .
      </li>
      <li>Nhập danh sách giáo viên (chọn “Giáo viên” bên dưới; lớp chủ nhiệm ghi ở cột Lớp chủ nhiệm).</li>
      <li>
        Nhập học sinh: cả trường ở đây, hoặc theo từng lớp ở{" "}
        <Link href={`${base}/hoc-vu`} className={link}>
          Học vụ → lớp → Thêm học sinh
        </Link>{" "}
        (file không cần cột Lớp).
      </li>
      <li>In phiếu kích hoạt theo lớp (Học vụ → lớp → In phiếu kích hoạt) và phát cho học sinh.</li>
    </ol>
  );
}

// Nhập danh sách cả trường (giáo viên hoặc học sinh), quyền student:import (Quản trị).
export function RosterImport() {
  const toast = useToast();
  const [kind, setKind] = useState<RosterKind>("STUDENT");
  const [preview, setPreview] = useState<RosterPreviewDto | null>(null);
  const [result, setResult] = useState<RosterConfirmDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onPreview(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get("file");
    if (!(file instanceof File) || file.size === 0) return setError("Chưa chọn file Excel (.xlsx)");
    if (file.size > ROSTER_MAX_BYTES) return setError(`File quá lớn (tối đa ${ROSTER_MAX_BYTES / 1024 / 1024} MB)`);
    setPending(true);
    setError(null);
    setResult(null);
    try {
      setPreview(await previewRoster(kind, file));
    } catch (err) {
      setPreview(null);
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  async function onConfirm() {
    if (!preview) return;
    setPending(true);
    setError(null);
    try {
      const done = await confirmRoster(preview.previewId);
      setResult(done);
      setPreview(null);
      toast.success(`Đã tạo ${done.created} tài khoản (bỏ qua ${done.skipped} dòng)`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-6">
      <ImportGuide />
      <form onSubmit={onPreview} className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Danh sách</span>
          <Select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as RosterKind);
              setPreview(null);
            }}
            className="w-auto"
          >
            <option value="STUDENT">Học sinh</option>
            <option value="TEACHER">Giáo viên</option>
          </Select>
        </label>
        <FileInput
          label="File Excel (.xlsx, tối đa 2 MB, 3000 dòng)"
          buttonLabel="Chọn file Excel"
          name="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          required
          className="min-w-64 flex-1"
        />
        <Button type="submit" disabled={pending}>
          {pending && !preview ? "Đang đọc file…" : "Xem trước"}
        </Button>
        <Button onClick={() => downloadTemplate(kind).catch((err) => setError(errorText(err)))} variant="secondary">
          Tải file mẫu
        </Button>
      </form>

      <p className="max-w-3xl text-sm text-muted">
        File mẫu chỉ có dữ liệu giả. Dữ liệu học sinh thật là dữ liệu cá nhân (có em dưới 16 tuổi): chỉ nhập khi nhà trường cho phép. Hệ thống
        chỉ lưu mã, họ tên, lớp, ngày sinh và giới tính (tuỳ chọn). Cột Email của học sinh cũng tuỳ chọn: chỉ điền email do nhà trường cấp
        (vd. Google Workspace for Education); có email thì em đăng nhập và tự lấy lại mật khẩu bằng email đó.
      </p>

      {error && <p className={errorClass}>{error}</p>}

      {preview && <RosterPreview preview={preview} kind={kind} pending={pending} onConfirm={onConfirm} />}

      {result && result.slips.length === 0 && (
        <p className="text-sm">Không có tài khoản mới nào được tạo (bỏ qua {result.skipped} dòng).</p>
      )}
      {result && <SlipResult slips={result.slips} onClose={() => setResult(null)} />}
    </div>
  );
}
