"use client";

import type { PostDto } from "@pvh/shared";
import { useState } from "react";
import { fromDateTimeLocal } from "@/shared/lib/format";
import { deletePost, runPostAction } from "../api/posts-api";
import { Button, DateTimeInput, errorClass, Textarea, useConfirm } from "@/shared/ui";

interface Props {
  post: PostDto;
  onChanged: (post: PostDto) => void;
  onDeleted: () => void;
}

type Panel = "reject" | "approve-schedule" | "reschedule" | null;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Các nút thao tác theo `post.actions` (server đã lọc theo quyền và trạng thái).
export function PostActions({ post, onChanged, onDeleted }: Props) {
  const ask = useConfirm();
  const [panel, setPanel] = useState<Panel>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const can = (action: PostDto["actions"][number]) => post.actions.includes(action);

  async function run(task: () => Promise<PostDto | void>) {
    setPending(true);
    setError(null);
    try {
      const result = await task();
      setPanel(null);
      setValue("");
      if (result) onChanged(result);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  const act = (action: Parameters<typeof runPostAction>[1], body?: Parameters<typeof runPostAction>[2]) =>
    run(() => runPostAction(post.id, action, body));

  const open = (next: Exclude<Panel, null>) => {
    setPanel(next);
    setValue("");
    setError(null);
  };

  // datetime-local trả giờ địa phương (không kèm múi giờ); đổi sang ISO UTC để gửi lên server.
  const publishAtIso = () => (value ? fromDateTimeLocal(value) : "");

  async function confirmDelete() {
    const permanent = post.status !== "DRAFT";
    const message = permanent
      ? `Xóa vĩnh viễn bài "${post.title}"? Không thể khôi phục.`
      : `Xóa bài nháp "${post.title}"?`;
    if (await ask(message)) run(async () => deletePost(post.id).then(onDeleted));
  }

  if (post.actions.length === 0) return null;

  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap gap-2">
        {can("submit") && (
          <Button disabled={pending} size="sm" onClick={() => act("submit")}>
            Gửi duyệt
          </Button>
        )}
        {can("approve") && (
          <>
            <Button
              
              disabled={pending}
              size="sm"
              onClick={async () => (await ask("Duyệt và đăng ngay bài này?")) && act("approve")}
            >
              Duyệt &amp; đăng ngay
            </Button>
            <Button disabled={pending} variant="secondary" size="sm" onClick={() => open("approve-schedule")}>
              Duyệt &amp; hẹn giờ
            </Button>
          </>
        )}
        {can("reject") && (
          <Button disabled={pending} variant="secondary" size="sm" onClick={() => open("reject")}>
            Từ chối
          </Button>
        )}
        {can("reschedule") && (
          <Button disabled={pending} variant="secondary" size="sm" onClick={() => open("reschedule")}>
            Dời lịch
          </Button>
        )}
        {can("publish") && (
          <Button
            
            disabled={pending}
            size="sm"
            onClick={async () => (await ask("Đăng bài ngay bây giờ?")) && act("publish")}
          >
            Đăng ngay
          </Button>
        )}
        {can("cancel_schedule") && (
          <Button disabled={pending} variant="secondary" size="sm" onClick={() => act("cancel_schedule")}>
            Hủy lịch
          </Button>
        )}
        {can("unpublish") && (
          <Button
            
            disabled={pending}
            variant="secondary" size="sm"
            onClick={async () => (await ask("Gỡ bài này khỏi trang công khai?")) && act("unpublish")}
          >
            Gỡ bài
          </Button>
        )}
        {can("restore") && (
          <Button disabled={pending} variant="secondary" size="sm" onClick={() => act("restore")}>
            Khôi phục về nháp
          </Button>
        )}
        {can("delete") && (
          <Button disabled={pending} variant="secondary" size="sm" onClick={confirmDelete}>
            {post.status === "DRAFT" ? "Xóa nháp" : "Xóa vĩnh viễn"}
          </Button>
        )}
      </div>

      {panel === "reject" && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1 space-y-1 text-sm">
            <span>Lý do từ chối (gửi cho tác giả)</span>
            <Textarea value={value} onChange={(e) => setValue(e.target.value)} rows={2}  />
          </label>
          <Button
            
            disabled={pending || !value.trim()}
            size="sm"
            onClick={() => act("reject", { reason: value.trim() })}
          >
            Xác nhận từ chối
          </Button>
        </div>
      )}

      {(panel === "approve-schedule" || panel === "reschedule") && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span>Thời điểm đăng</span>
            <DateTimeInput aria-label="Thời điểm đăng" value={value} onValueChange={setValue} />
          </label>
          <Button
            
            disabled={pending || !value}
            size="sm"
            onClick={() => act(panel === "reschedule" ? "reschedule" : "approve", { publishAt: publishAtIso() })}
          >
            {panel === "reschedule" ? "Xác nhận dời lịch" : "Xác nhận duyệt & hẹn giờ"}
          </Button>
        </div>
      )}

      {error && <p className={errorClass}>{error}</p>}
    </div>
  );
}
