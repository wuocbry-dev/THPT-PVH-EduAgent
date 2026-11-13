"use client";

import type { PostDto, PostRevisionDiffDto } from "@pvh/shared";
import { useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, DataState, errorClass, Section, Select, Table, useConfirm, useToast } from "@/shared/ui";
import { comparePostRevisions, getPostRevisions, restorePostRevision } from "../api/posts-api";

const MARK = { same: "", added: "+ ", removed: "− " } as const;
const LABEL = { same: "Giữ nguyên", added: "Thêm", removed: "Bỏ" } as const;
const TONE = {
  same: "",
  added: "border-l-4 border-success bg-success-soft",
  removed: "border-l-4 border-danger bg-danger-soft line-through decoration-danger/60",
} as const;

// Khoá "bài:từ:đến"; rỗng = chưa chọn.
const loadDiff = (key: string): Promise<PostRevisionDiffDto | null> => {
  if (!key) return Promise.resolve(null);
  const [id = "", from = "", to = ""] = key.split(":");
  return comparePostRevisions(id, Number(from), Number(to));
};

// Phiên bản bài viết (bước 36): mỗi lần lưu nội dung là một bản. So sánh hai bản theo đoạn; khôi phục bản cũ tạo bản mới
// bằng nội dung cũ (bài nháp/bị từ chối: tác giả; chờ duyệt/hẹn giờ/đã đăng: Ban giám hiệu, biên tập viên).
export function PostRevisions({ post, onRestored }: { post: PostDto; onRestored: (post: PostDto) => void }) {
  const list = useData(getPostRevisions, post.id);
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = useConfirm();
  const toast = useToast();
  const rows = list.data ?? [];
  const latest = rows[0]?.version ?? 0;
  const b = to ?? latest;
  const a = from ?? rows[1]?.version ?? latest;
  const diff = useData(loadDiff, rows.length > 1 && a !== b ? `${post.id}:${a}:${b}` : "");
  const canRestore = post.actions.includes("edit") || post.actions.includes("revise");

  async function onRestore(version: number) {
    const ok = await ask({
      title: `Khôi phục bản ${version}?`,
      message:
        post.status === "PUBLISHED"
          ? "Nội dung của bản này thay cho nội dung đang đăng (tạo một phiên bản mới, không xoá bản nào). Trang công khai cập nhật ngay và tác giả được báo."
          : "Nội dung của bản này thay cho nội dung hiện tại (tạo một phiên bản mới, không xoá bản nào).",
      confirmLabel: "Khôi phục",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const restored = await restorePostRevision(post.id, version);
      toast.success(`Đã khôi phục bản ${version}.`);
      onRestored(restored);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const option = (r: (typeof rows)[number]) => (
    <option key={r.version} value={r.version}>
      Bản {r.version} – {formatDateTime(r.createdAt)} – {r.editorName}
    </option>
  );

  return (
    <Section title="Phiên bản" description="Mỗi lần lưu nội dung tạo một phiên bản. Phiên bản không sửa hay xoá được.">
      <DataState loading={!list.data && !list.error} error={list.error} onRetry={list.reload} hasData={!!list.data}>
        <Table dense label="Các phiên bản">
          <thead className="border-b border-border">
            <tr>
              <th className="px-2 py-2">Bản</th>
              <th className="px-2 py-2">Lúc</th>
              <th className="px-2 py-2">Người sửa</th>
              <th className="px-2 py-2">Ghi chú</th>
              <th className="px-2 py-2">
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.version}>
                <td className="px-2 py-1.5 whitespace-nowrap">
                  {r.version} {r.current && <Badge tone="primary">Đang dùng</Badge>}
                </td>
                <td className="px-2 py-1.5 whitespace-nowrap">{formatDateTime(r.createdAt)}</td>
                <td className="px-2 py-1.5">{r.editorName}</td>
                <td className="px-2 py-1.5">{r.note ?? "–"}</td>
                <td className="px-2 py-1.5">
                  {!r.current && canRestore && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void onRestore(r.version)}>
                      Khôi phục
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        {error && <p className={errorClass}>{error}</p>}
        {rows.length > 1 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-sm">
                <span className="block">So sánh bản</span>
                <Select value={a} onChange={(e) => setFrom(Number(e.target.value))} className="w-auto">
                  {rows.map(option)}
                </Select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="block">với bản</span>
                <Select value={b} onChange={(e) => setTo(Number(e.target.value))} className="w-auto">
                  {rows.map(option)}
                </Select>
              </label>
            </div>
            {a === b ? (
              <p className="text-sm text-muted">Chọn hai bản khác nhau để so sánh.</p>
            ) : (
              <DataState loading={!diff.data && !diff.error} error={diff.error} onRetry={diff.reload} hasData={!!diff.data}>
                {diff.data && (
                  <div className="space-y-2">
                    {diff.data.title.from !== diff.data.title.to && (
                      <p className="text-sm">
                        Tiêu đề: <span className="line-through">{diff.data.title.from}</span> → <strong>{diff.data.title.to}</strong>
                      </p>
                    )}
                    {diff.data.summary.from !== diff.data.summary.to && <p className="text-sm">Sapo đã đổi.</p>}
                    {diff.data.thumbnailChanged && <p className="text-sm">Ảnh đại diện hoặc chú thích ảnh đã đổi.</p>}
                    {diff.data.attachmentsChanged && <p className="text-sm">Tệp đính kèm đã đổi.</p>}
                    {diff.data.blocks.every((x) => x.kind === "same") ? (
                      <Alert tone="info">Nội dung hai bản giống nhau.</Alert>
                    ) : (
                      <ol className="space-y-1" aria-label={`Khác biệt giữa bản ${a} và bản ${b}`}>
                        {diff.data.blocks.map((x, i) => (
                          <li key={i} className={`rounded-lg px-3 py-1.5 text-sm ${TONE[x.kind]}`}>
                            <span className="sr-only">{LABEL[x.kind]}: </span>
                            <span aria-hidden className="font-mono">
                              {MARK[x.kind]}
                            </span>
                            {x.text}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}
              </DataState>
            )}
          </div>
        )}
      </DataState>
    </Section>
  );
}
