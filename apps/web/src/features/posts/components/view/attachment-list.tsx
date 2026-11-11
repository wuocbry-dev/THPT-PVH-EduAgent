import { MEDIA_DOCUMENT_MIME_TYPES } from "@pvh/shared";
import { Download, FileSpreadsheet, FileText, Paperclip, Presentation, type LucideIcon } from "lucide-react";

export interface AttachmentItem {
  key: string;
  name: string;
  mimeType: string;
  size: number;
  // Liên kết tải về (API trả Content-Disposition: attachment); không có khi xem trước bài chưa đăng.
  href?: string;
}

const TYPES: Record<(typeof MEDIA_DOCUMENT_MIME_TYPES)[number], { label: string; icon: LucideIcon }> = {
  "application/pdf": { label: "PDF", icon: FileText },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { label: "Word", icon: FileText },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { label: "Excel", icon: FileSpreadsheet },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { label: "PowerPoint", icon: Presentation },
};

export const attachmentType = (mime: string) => TYPES[mime as keyof typeof TYPES] ?? { label: "Tệp", icon: Paperclip };

export function formatBytes(size: number): string {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

// Khối "Tệp đính kèm" cuối bài: tên, loại, dung lượng, nút tải. Tệp không bao giờ mở ngay trong trang.
export function AttachmentList({ items }: { items: AttachmentItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="tep-dinh-kem" className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <h2 id="tep-dinh-kem" className="mb-3 flex items-center gap-2 font-semibold text-navy">
        <Paperclip className="size-4" aria-hidden /> Tệp đính kèm
      </h2>
      <ul className="divide-y divide-border">
        {items.map((a) => {
          const type = attachmentType(a.mimeType);
          return (
            <li key={a.key} className="flex items-center gap-3 py-2">
              <type.icon className="size-5 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{a.name}</p>
                <p className="text-xs text-muted">
                  {type.label} · {formatBytes(a.size)}
                </p>
              </div>
              {a.href && (
                <a
                  href={a.href}
                  rel="nofollow"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border-strong px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary-soft"
                >
                  <Download className="size-4" aria-hidden /> Tải về
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
