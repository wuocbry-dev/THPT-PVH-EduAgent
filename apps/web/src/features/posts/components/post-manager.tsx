"use client";

import { POST_STATUS_NAMES, POST_STATUSES, type PostDto, type PostStatus } from "@pvh/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { CategorySelect } from "@/features/categories";

import { listManagePosts } from "../api/posts-api";
import { PostStatusBadge } from "./post-status-badge";
import { EmptyState, ErrorState, Select, Skeleton, Table } from "@/shared/ui";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Danh sách bài viết trong CMS, lọc theo trạng thái và chuyên mục.
export function PostManager() {
  const base = usePortalBase();
  const [status, setStatus] = useState<PostStatus | "">("");
  const [categoryId, setCategoryId] = useState("");
  const [posts, setPosts] = useState<PostDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    listManagePosts({ status, categoryId })
      .then((data) => {
        if (!current) return;
        setPosts(data);
        setError(null);
      })
      .catch((err) => current && setError(errorText(err)));
    return () => {
      current = false;
    };
  }, [status, categoryId, version]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value as PostStatus | "")}
            className="w-auto"
          >
            <option value="">Mọi trạng thái</option>
            {POST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {POST_STATUS_NAMES[s]}
              </option>
            ))}
          </Select>
          <CategorySelect value={categoryId} onChange={setCategoryId} emptyLabel="Mọi chuyên mục" />
        </div>
        <Link href={`${base}/bai-viet/moi`} className="rounded-xl bg-primary px-4 py-2 text-primary-foreground">
          Viết bài mới
        </Link>
      </div>

      {error && <ErrorState message={error} onRetry={() => setVersion((v) => v + 1)} />}
      {posts === null && !error && <Skeleton />}

      {posts && (
        <Table>
          <thead className="border-b border-border">
            <tr>
              <th className="py-2 pr-4">Tiêu đề</th>
              <th className="py-2 pr-4">Tác giả</th>
              <th className="py-2 pr-4">Chuyên mục</th>
              <th className="py-2 pr-4">Trạng thái</th>
              <th className="py-2">Thời điểm đăng</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {posts.map((post) => (
              <tr key={post.id}>
                <td className="py-2 pr-4">
                  <Link href={`${base}/bai-viet/${post.id}`} className="underline">
                    {post.title}
                  </Link>
                  {post.source === "TELEGRAM" && (
                    <span className="ml-2 rounded-xl bg-primary-soft px-1.5 py-0.5 text-xs text-primary">Tạo qua Telegram</span>
                  )}
                </td>
                <td className="py-2 pr-4">{post.authorName}</td>
                <td className="py-2 pr-4">{post.categoryName ?? "—"}</td>
                <td className="py-2 pr-4">
                  <PostStatusBadge status={post.status} />
                </td>
                <td className="py-2">
                  {post.publishedAt
                    ? formatDateTime(post.publishedAt)
                    : post.publishAt
                      ? `Hẹn ${formatDateTime(post.publishAt)}`
                      : "—"}
                </td>
              </tr>
            ))}
            {posts.length === 0 && (
              <tr>
                <td colSpan={5} className="py-2">
                  <EmptyState title="Không có bài viết phù hợp." className="border-0">Đổi trạng thái/chuyên mục đang lọc, hoặc bấm Viết bài mới.</EmptyState>
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      )}
    </div>
  );
}
