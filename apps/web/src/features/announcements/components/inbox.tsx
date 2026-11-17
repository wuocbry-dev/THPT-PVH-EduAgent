"use client";

import { AssistantPageMark } from "@/shared/lib/assistant-page";
import type { InboxItemDto } from "@pvh/shared";
import Link from "next/link";
import { useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { getInbox, markRead } from "../api/announcements-api";
import { AnnouncementFiles } from "./announcement-files";
import { Badge, Button, EmptyState, errorClass, Skeleton, ErrorState } from "@/shared/ui";

const readBody = (item: InboxItemDto) =>
  item.kind === "ANNOUNCEMENT" ? { announcementIds: [item.id] } : { notificationIds: [item.id] };

function InboxEntry({ item, onOpen }: { item: InboxItemDto; onOpen: (item: InboxItemDto) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`rounded-xl border p-3 ${item.read ? "border-border " : "border-primary-soft-border bg-primary-soft/40"}`}>
      {/* Cả dòng là nút mở/đóng nội dung (dạng hàng, chữ căn trái và xuống dòng được — không dùng <Button>). */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!item.read) onOpen(item);
        }}
        className="block w-full rounded-lg text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <span className="flex flex-wrap items-center gap-2">
          {!item.read && <Badge tone="primary">Mới</Badge>}
          {item.important && <Badge tone="danger">Quan trọng</Badge>}
          {item.pinned && <Badge tone="warning">Ghim</Badge>}
          <strong className="text-base text-foreground">{item.title}</strong>
        </span>
        <span className="mt-1 block text-sm text-muted">
          {formatDateTime(item.createdAt)}
          {item.senderName && ` · ${item.senderName}`}
          {item.audienceLabel && ` · ${item.audienceLabel}`}
          {item.kind === "NOTIFICATION" && " · Thông báo hệ thống"}
          {item.editedAt && ` · Đã chỉnh sửa lúc ${formatDateTime(item.editedAt)}`}
          {item.attachments.length > 0 && ` · ${item.attachments.length} tệp/ảnh`}
        </span>
      </button>
      {open && item.kind === "ANNOUNCEMENT" && <AssistantPageMark page={{ kind: "announcement", id: item.id, title: item.title }} />}
      {open &&
        (item.kind === "ANNOUNCEMENT" ? (
          // Nội dung đã được máy chủ làm sạch (sanitizeContent) trước khi lưu.
          <>
            <div className="rich-content mt-2 leading-relaxed" dangerouslySetInnerHTML={{ __html: item.body }} />
            <AnnouncementFiles announcementId={item.id} files={item.attachments} />
          </>
        ) : (
          <>
            <p className="mt-2 whitespace-pre-line">{item.body}</p>
            {/* Bước 45: thông báo hệ thống có loại tin → trang xử lý trong cổng của người nhận (đường dẫn nội bộ do máy chủ dựng). */}
            {item.link?.startsWith("/") && (
              <Link href={item.link} className="mt-2 inline-block text-sm font-medium text-primary underline">
                Mở trang
              </Link>
            )}
          </>
        ))}
    </li>
  );
}

// Hộp thông báo: thông báo đúng đối tượng (trường, khối, lớp, nhân sự) và thông báo hệ thống của chính mình.
// Mở một mục thì đánh dấu đã đọc. `limit`: chỉ hiện vài mục mới nhất (trang chủ).
export function Inbox({ limit, moreHref }: { limit?: number; moreHref?: string }) {
  const inbox = useData(getInbox, undefined);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      inbox.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (inbox.error) return <ErrorState message={inbox.error} onRetry={inbox.reload} />;
  if (!inbox.data) return <Skeleton />;
  const items = limit ? inbox.data.items.slice(0, limit) : inbox.data.items;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>
          {inbox.data.unread > 0 ? (
            <>
              Có <strong>{inbox.data.unread}</strong> thông báo chưa đọc
            </>
          ) : (
            "Không có thông báo chưa đọc"
          )}
        </span>
        {!limit && inbox.data.unread > 0 && (
          <Button variant="secondary" size="sm" onClick={() => void run(() => markRead({ all: true }))}>
            Đánh dấu tất cả đã đọc
          </Button>
        )}
        {moreHref && (
          <Link href={moreHref} className="underline">
            Xem tất cả
          </Link>
        )}
      </div>
      {error && <p className={errorClass}>{error}</p>}
      {items.length === 0 ? (
        <EmptyState>Chưa có thông báo nào.</EmptyState>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <InboxEntry key={`${item.kind}-${item.id}`} item={item} onOpen={(i) => void run(() => markRead(readBody(i)))} />
          ))}
        </ul>
      )}
    </div>
  );
}
