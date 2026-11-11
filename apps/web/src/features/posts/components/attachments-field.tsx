"use client";

import {
  MEDIA_DOCUMENT_MAX_BYTES,
  MEDIA_DOCUMENT_MIME_TYPES,
  POST_ATTACHMENT_NAME_MAX,
  POST_ATTACHMENTS_MAX,
  type PostAttachmentDto,
} from "@pvh/shared";
import { ArrowDown, ArrowUp, Upload, X } from "lucide-react";
import { useState, type DragEvent } from "react";
import { uploadMedia } from "@/features/media";
import { Alert, errorClass, Input } from "@/shared/ui";
import { attachmentType, formatBytes } from "./view/attachment-list";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Tên hiển thị mặc định: tên tệp bỏ đuôi.
const baseName = (file: File) => file.name.replace(/\.[^.]+$/, "").slice(0, POST_ATTACHMENT_NAME_MAX);

// Bước 30 – tệp đính kèm của bài (PDF, DOCX, XLSX, PPTX): kéo thả hoặc chọn tệp, đổi tên hiển thị, sắp thứ tự, xoá.
// Tải lên qua luồng media có sẵn (presign → PUT → complete, server kiểm tra magic bytes).
export function AttachmentsField({ value, onChange }: { value: PostAttachmentDto[]; onChange: (next: PostAttachmentDto[]) => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  async function add(files: File[]) {
    setError(null);
    let next = value;
    for (const file of files) {
      if (next.length >= POST_ATTACHMENTS_MAX) {
        setError(`Mỗi bài tối đa ${POST_ATTACHMENTS_MAX} tệp đính kèm`);
        break;
      }
      if (!(MEDIA_DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
        setError(`"${file.name}": chỉ nhận PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx)`);
        continue;
      }
      setProgress(0);
      try {
        const media = await uploadMedia(file, setProgress);
        next = [...next, { mediaId: media.id, name: baseName(file), mimeType: media.mimeType, size: media.size }];
        onChange(next);
      } catch (err) {
        setError(`"${file.name}": ${errorText(err)}`);
      } finally {
        setProgress(null);
      }
    }
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setOver(false);
    void add([...e.dataTransfer.files]);
  }

  const move = (from: number, to: number) => {
    if (to < 0 || to >= value.length) return;
    const next = [...value];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };

  return (
    <fieldset className="space-y-2 text-sm">
      <legend className="font-medium">Tệp đính kèm</legend>
      <Alert tone="warning">
        Tệp đính kèm hiện công khai cùng bài đã đăng. Tài liệu nội bộ (danh sách học sinh, hồ sơ, đề kiểm tra…) không đính vào
        tin tức: hãy dùng Thư viện số (kho riêng tư).
      </Alert>
      {value.length > 0 && (
        <ol className="space-y-2">
          {value.map((a, i) => {
            const type = attachmentType(a.mimeType);
            return (
              <li key={a.mediaId} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-2">
                <type.icon className="size-5 shrink-0 text-primary" aria-hidden />
                <Input
                  aria-label={`Tên hiển thị tệp ${i + 1}`}
                  value={a.name}
                  maxLength={POST_ATTACHMENT_NAME_MAX}
                  onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                  className="min-w-40 flex-1"
                />
                <span className="text-xs text-muted">
                  {type.label} · {formatBytes(a.size)}
                </span>
                <span className="flex gap-1">
                  <IconButton label="Lên trước" onClick={() => move(i, i - 1)} icon={ArrowUp} />
                  <IconButton label="Xuống sau" onClick={() => move(i, i + 1)} icon={ArrowDown} />
                  <IconButton label="Bỏ tệp" onClick={() => onChange(value.filter((_, j) => j !== i))} icon={X} />
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex cursor-pointer flex-col items-center gap-1 rounded-2xl border-2 border-dashed p-4 text-center text-muted ${over ? "border-primary bg-primary-soft" : "border-border-strong"}`}
      >
        <Upload className="size-5" aria-hidden />
        <span>
          Kéo thả hoặc bấm để chọn tệp PDF, DOCX, XLSX, PPTX (tối đa {MEDIA_DOCUMENT_MAX_BYTES / 1024 / 1024} MB mỗi tệp,{" "}
          {POST_ATTACHMENTS_MAX} tệp mỗi bài)
        </span>
        <input
          type="file"
          multiple
          accept={MEDIA_DOCUMENT_MIME_TYPES.join(",")}
          disabled={progress !== null}
          className="sr-only"
          onChange={(e) => {
            const files = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = "";
            void add(files);
          }}
        />
      </label>
      {progress !== null && (
        <div role="status" className="space-y-1">
          <progress value={progress} max={100} className="w-full" aria-label="Tiến độ tải tệp" />
          <p className="text-muted">{progress < 100 ? `Đang tải lên… ${progress}%` : "Đang kiểm tra tệp…"}</p>
        </div>
      )}
      {error && <p className={errorClass}>{error}</p>}
    </fieldset>
  );
}

function IconButton({ label, icon: Icon, onClick }: { label: string; icon: typeof X; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="rounded-full p-1.5 text-muted hover:bg-primary-soft hover:text-foreground">
      <Icon className="size-4" aria-hidden />
    </button>
  );
}
