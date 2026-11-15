"use client";

import { LEAVE_SITE_TEXT, LIBRARY_REPORT_NOTE_MAX, LIBRARY_REPORT_REASON_NAMES, LIBRARY_REPORT_REASONS, type LibraryReportReason } from "@pvh/shared";
import { ExternalLink, Flag } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { errorText } from "@/shared/lib/use-data";
import { Button, Dialog, errorClass, Field, Select, Textarea, useConfirm, useToast } from "@/shared/ui";
import { reportItem } from "../api/library-api";

// Bước 44: tài liệu "Liên kết ngoài" – không nhúng trang khác, chỉ một nút mở tab mới (noopener noreferrer) sau khi báo rõ
// người đọc sắp rời trang của trường.
export function ExternalLinkButton({ url }: { url: string }) {
  const confirm = useConfirm();
  async function open() {
    const ok = await confirm({ title: "Mở trang gốc?", message: `${LEAVE_SITE_TEXT} ${new URL(url).hostname}`, confirmLabel: "Mở trang gốc" });
    if (ok) window.open(url, "_blank", "noopener,noreferrer");
  }
  return (
    <div className="space-y-2 rounded-2xl border border-border bg-surface p-4">
      <p className="text-sm text-muted">{LEAVE_SITE_TEXT}</p>
      <Button onClick={open}>
        <ExternalLink aria-hidden className="size-4" />
        Mở trang gốc
      </Button>
    </div>
  );
}

// Bước 44: báo tài liệu có vấn đề – ai đọc được tài liệu thì báo được, mỗi người một lần. Đủ người báo thì tài liệu tự ẩn
// chờ thủ thư kiểm tra.
export function ReportProblemButton({ itemId }: { itemId: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<LibraryReportReason>("WRONG_CONTENT");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await reportItem(itemId, reason, note.trim() || null);
      setOpen(false);
      setDone(true);
      toast.success(res.hidden ? "Cảm ơn bạn. Tài liệu đã tạm ẩn để thư viện kiểm tra." : "Cảm ơn bạn. Thư viện sẽ kiểm tra tài liệu này.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setOpen(false);
        setDone(true);
      }
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} disabled={done}>
        <Flag aria-hidden className="size-4" />
        {done ? "Đã báo có vấn đề" : "Báo có vấn đề"}
      </Button>
      {error && !open && <p className={errorClass}>{error}</p>}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Báo tài liệu có vấn đề"
        description="Thủ thư sẽ kiểm tra. Mỗi người báo một lần cho mỗi tài liệu."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Huỷ
            </Button>
            <Button loading={busy} onClick={send}>
              Gửi
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Vấn đề">
            {(p) => (
              <Select {...p} value={reason} onChange={(e) => setReason(e.target.value as LibraryReportReason)}>
                {LIBRARY_REPORT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {LIBRARY_REPORT_REASON_NAMES[r]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Ghi chú (tuỳ chọn)" hint={`Tối đa ${LIBRARY_REPORT_NOTE_MAX} ký tự; chỉ thủ thư xem.`}>
            {(p) => (
              <Textarea {...p} rows={3} maxLength={LIBRARY_REPORT_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
            )}
          </Field>
          {error && <p className={errorClass}>{error}</p>}
        </div>
      </Dialog>
    </>
  );
}
