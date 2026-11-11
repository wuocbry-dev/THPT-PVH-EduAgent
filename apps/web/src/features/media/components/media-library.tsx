"use client";

import {
  MEDIA_IMAGE_MAX_BYTES,
  MEDIA_IMAGE_MIME_TYPES,
  MEDIA_VIDEO_MAX_BYTES,
  MEDIA_VIDEO_MIME_TYPES,
  type MediaDto,
} from "@pvh/shared";
import { X } from "lucide-react";
import { useEffect, useState, type ChangeEvent } from "react";
import { mediaSrc } from "@/shared/lib/media-url";

import { deleteMedia, listMedia, uploadMedia } from "../api/media-api";
import { Button, EmptyState, errorClass, ErrorState, FileInput, Skeleton, Tabs, useConfirm } from "@/shared/ui";

// Thư viện chỉ có ảnh và video; tệp đính kèm (PDF, Office) có vùng riêng trong form soạn bài.
type VisualKind = "IMAGE" | "VIDEO";

interface Props {
  // Giới hạn loại được chọn/tải lên (ảnh đại diện chỉ nhận ảnh); bỏ trống = cả ảnh và video.
  kind?: VisualKind;
  onSelect?: (media: MediaDto) => void;
  // Bước 30: chọn nhiều ảnh một lần (album), theo thứ tự bấm.
  multiple?: boolean;
  onSelectMany?: (media: MediaDto[]) => void;
  onClose: () => void;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const FILTERS: { value: VisualKind | "ALL"; label: string }[] = [
  { value: "ALL", label: "Tất cả" },
  { value: "IMAGE", label: "Ảnh" },
  { value: "VIDEO", label: "Video" },
];

// Thư viện ảnh/video: tải file mới lên (có thanh tiến độ) hoặc bấm một file có sẵn để chọn (hoặc chọn nhiều).
export function MediaLibrary({ kind, onSelect, multiple = false, onSelectMany, onClose }: Props) {
  const ask = useConfirm();
  const [items, setItems] = useState<MediaDto[] | null>(null);
  const [filter, setFilter] = useState<VisualKind | "ALL">(kind ?? "ALL");
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [picked, setPicked] = useState<MediaDto[]>([]);

  function choose(media: MediaDto) {
    if (!multiple) return onSelect?.(media);
    setPicked((cur) => (cur.some((m) => m.id === media.id) ? cur.filter((m) => m.id !== media.id) : [...cur, media]));
  }

  useEffect(() => {
    let current = true;
    listMedia(filter === "ALL" ? undefined : filter)
      .then((data) => {
        if (!current) return;
        setItems(data);
        setLoadError(null);
      })
      .catch((err) => current && setLoadError(errorText(err)));
    return () => {
      current = false;
    };
  }, [filter, version]);

  const accept = [
    ...(kind !== "VIDEO" ? MEDIA_IMAGE_MIME_TYPES : []),
    ...(kind !== "IMAGE" ? MEDIA_VIDEO_MIME_TYPES : []),
  ];

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    setError(null);
    setProgress(0);
    try {
      const media = await uploadMedia(file, setProgress);
      if (media.kind === "DOCUMENT") throw new Error("Tệp đính kèm hãy thêm ở mục Tệp đính kèm của bài");
      setItems((cur) => (filter === "ALL" || filter === media.kind ? [media, ...(cur ?? [])] : cur));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProgress(null);
    }
  }

  async function onDelete(media: MediaDto) {
    if (!(await ask("Xoá file này khỏi thư viện?"))) return;
    setError(null);
    try {
      await deleteMedia(media.id);
      setItems((cur) => cur?.filter((m) => m.id !== media.id) ?? cur);
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{kind === "IMAGE" ? "Thư viện ảnh" : "Thư viện ảnh và video"}</h3>
        <Button onClick={onClose} variant="ghost">
          Đóng
        </Button>
      </div>
      <FileInput
        label={
          kind === "IMAGE"
            ? `Tải ảnh lên (JPEG, PNG, WebP, GIF; tối đa ${MEDIA_IMAGE_MAX_BYTES / 1024 / 1024} MB)`
            : `Tải lên ảnh (JPEG, PNG, WebP, GIF; tối đa ${MEDIA_IMAGE_MAX_BYTES / 1024 / 1024} MB) hoặc video (MP4, WebM; tối đa ${MEDIA_VIDEO_MAX_BYTES / 1024 / 1024} MB)`
        }
        buttonLabel={kind === "IMAGE" ? "Chọn ảnh" : "Chọn ảnh hoặc video"}
        accept={accept.join(",")}
        disabled={progress !== null}
        onChange={onFile}
      />
      {progress !== null && (
        <div className="space-y-1" role="status">
          <progress value={progress} max={100} className="w-full" aria-label="Tiến độ tải lên" />
          <p className="text-sm text-muted">{progress < 100 ? `Đang tải lên… ${progress}%` : "Đang kiểm tra file…"}</p>
        </div>
      )}
      {error && <p className={errorClass}>{error}</p>}
      {loadError && <ErrorState message={loadError} onRetry={() => setVersion((v) => v + 1)} />}
      {!kind && (
        <Tabs
          label="Lọc theo loại"
          items={FILTERS.map((f) => ({ id: f.value, label: f.label }))}
          value={filter}
          onChange={(v) => {
            setItems(null);
            setFilter(v);
          }}
        />
      )}
      {items === null && !error && <Skeleton />}
      {items?.length === 0 && <EmptyState>Chưa có file nào.</EmptyState>}
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
        {items?.map((media) => {
          const order = picked.findIndex((m) => m.id === media.id);
          return (
          <li key={media.id} className="relative">
            <button
              type="button"
              onClick={() => choose(media)}
              title={multiple ? "Chọn / bỏ chọn ảnh" : media.kind === "VIDEO" ? "Chèn video" : "Chèn ảnh"}
              aria-pressed={multiple ? order >= 0 : undefined}
              className={`block aspect-square w-full overflow-hidden rounded-xl border hover:ring-2 ${order >= 0 ? "border-primary ring-2 ring-primary" : "border-border"}`}
            >
              {order >= 0 && (
                <span className="absolute left-1 top-1 z-10 grid size-6 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                  {order + 1}
                </span>
              )}
              {media.kind === "VIDEO" ? (
                <>
                  <video src={mediaSrc(media.url)} preload="metadata" muted className="h-full w-full object-cover" />
                  <span className="absolute bottom-1 left-1 rounded-xl bg-black/70 px-1 text-xs text-white">▶ Video</span>
                </>
              ) : (
                // Ảnh từ API/R2 khác nguồn gốc; không dùng next/image để khỏi phải khai báo remotePatterns.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mediaSrc(media.url)} alt="" loading="lazy" className="h-full w-full object-cover" />
              )}
            </button>
            {/* Nút nhỏ phủ trên ảnh: nền đen mờ cố định để thấy được trên mọi ảnh (ngoại lệ lớp phủ trên ảnh). */}
            <button
              type="button"
              onClick={() => onDelete(media)}
              title="Xoá file"
              aria-label="Xoá file"
              className="absolute top-1 right-1 grid size-7 place-items-center rounded-full bg-black/70 text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
          );
        })}
      </ul>
      {multiple && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={picked.length === 0} onClick={() => onSelectMany?.(picked)}>
            Chọn {picked.length} ảnh
          </Button>
          <span className="text-sm text-muted">Bấm ảnh theo thứ tự muốn hiển thị.</span>
        </div>
      )}
    </div>
  );
}
