"use client";

import type { PrivateFileDto } from "@pvh/shared";
import { FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { downloadSigned, formatBytes } from "@/shared/lib/private-upload";
import { errorText } from "@/shared/lib/use-data";
import { Button, useToast } from "@/shared/ui";
import { announcementFileUrl } from "../api/announcements-api";

const isImage = (f: PrivateFileDto) => f.mimeType.startsWith("image/");

// Ảnh ở kho riêng tư: xin URL ký sẵn (5 phút) khi hiện; máy chủ kiểm người xem trước khi cấp.
function PrivateImage({ announcementId, file }: { announcementId: string; file: PrivateFileDto }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    announcementFileUrl(announcementId, file.id)
      .then((r) => current && setSrc(mediaSrc(r.url)))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [announcementId, file.id]);
  if (failed) return <p className="text-sm text-muted">Không mở được ảnh {file.filename}.</p>;
  if (!src) return <div className="aspect-video w-full animate-pulse rounded-xl bg-surface-muted" aria-hidden />;
  return (
    // Ảnh riêng tư qua URL ký sẵn hết hạn nhanh: không qua next/image (bộ tối ưu sẽ lưu đệm ảnh).
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={file.filename} loading="lazy" className="max-h-96 w-full rounded-xl border border-border object-contain" />
  );
}

// Ảnh (album) và tệp đính kèm của một thông báo. Ảnh hiện ngay dưới nội dung; tệp tài liệu tải về.
export function AnnouncementFiles({ announcementId, files }: { announcementId: string; files: PrivateFileDto[] }) {
  const toast = useToast();
  if (files.length === 0) return null;
  const images = files.filter(isImage);
  const docs = files.filter((f) => !isImage(f));
  async function download(file: PrivateFileDto) {
    try {
      downloadSigned((await announcementFileUrl(announcementId, file.id)).url);
    } catch (err) {
      toast.error(errorText(err));
    }
  }
  return (
    <div className="mt-3 space-y-3">
      {images.length > 0 && (
        <div className={`grid gap-2 ${images.length > 1 ? "sm:grid-cols-2" : ""}`}>
          {images.map((f) => (
            <PrivateImage key={f.id} announcementId={announcementId} file={f} />
          ))}
        </div>
      )}
      {docs.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {docs.map((f) => (
            <li key={f.id}>
              <Button size="sm" variant="secondary" onClick={() => download(f)}>
                <FileText className="size-4" aria-hidden />
                {f.filename} ({formatBytes(f.size)})
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
