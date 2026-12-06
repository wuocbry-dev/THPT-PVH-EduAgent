"use client";

import { SOCIAL_TAB_NAMES, SOCIAL_TABS, type SocialTab } from "@pvh/shared";
import { CalendarDays, Megaphone, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { useData } from "@/shared/lib/use-data";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { Button, buttonStyles, DataState, Tabs } from "@/shared/ui";
import { listSocialPosts } from "../api/social-api";
import { SocialStatusBadge, TargetBadges } from "./social-status";

const EMPTY_TEXT: Record<SocialTab, string> = {
  upcoming: "Chưa có bài nào đang hẹn. Mở một bài đã đăng trên website và bấm “Chia sẻ lên mạng xã hội”, hoặc soạn bài tự do.",
  published: "Chưa có bài nào đã đăng lên Facebook/Zalo.",
  attention: "Không có bài nào cần xử lý (lỗi, bỏ qua, Zalo chờ đăng tay).",
  draft: "Chưa có bài nháp.",
};

// Danh sách bài mạng xã hội theo thẻ: Sắp đăng / Đã đăng / Cần chú ý / Nháp.
export function SocialPosts() {
  const base = usePortalBase();
  const [tab, setTab] = useState<SocialTab>("upcoming");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useData(listSocialPosts, { tab, page });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        <Link href={`${base}/lich-noi-dung`} className={buttonStyles({ variant: "secondary" })}>
          <CalendarDays aria-hidden className="size-4" /> Lịch nội dung
        </Link>
        <Link href={`${base}/mang-xa-hoi/moi`} className={buttonStyles({ variant: "primary" })}>
          <Plus aria-hidden className="size-4" /> Soạn bài tự do
        </Link>
      </div>
      <Tabs
        label="Bài mạng xã hội"
        items={SOCIAL_TABS.map((id) => ({ id, label: SOCIAL_TAB_NAMES[id] }))}
        value={tab}
        onChange={(next) => {
          setTab(next);
          setPage(1);
        }}
      >
        <DataState
          loading={!data && !error}
          error={error}
          onRetry={reload}
          empty={data?.items.length === 0}
          emptyIcon={Megaphone}
          emptyTitle="Chưa có bài"
          emptyText={EMPTY_TEXT[tab]}
        >
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {data?.items.map((p) => (
              <li key={p.id}>
                <Link href={`${base}/mang-xa-hoi/${p.id}`} className="flex gap-3 p-3 hover:bg-surface-muted sm:gap-4">
                  {p.cardUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- ảnh thẻ nhỏ trong kho của hệ thống
                    <img src={mediaSrc(p.cardUrl)} alt="" className="h-20 w-16 shrink-0 rounded-xl border border-border object-cover" />
                  ) : (
                    <span aria-hidden className="h-20 w-16 shrink-0 rounded-xl border border-border bg-surface-muted" />
                  )}
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium">{p.source.title ?? p.cardFields.headline}</span>
                      <SocialStatusBadge status={p.status} />
                    </span>
                    <span className="block text-sm text-muted">
                      {p.source.kind === "POST" ? "Bài website" : p.source.kind === "EVENT" ? "Sự kiện" : "Bài tự do"}
                      {p.publishAt ? ` · ${formatDateTime(p.publishAt)}` : ""}
                      {p.scheduledByName ? ` · hẹn bởi ${p.scheduledByName}` : ` · soạn bởi ${p.createdByName}`}
                    </span>
                    <TargetBadges targets={p.targets} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <nav aria-label="Trang" className="flex items-center justify-end gap-2 text-sm">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Trước
              </Button>
              <span className="tabular-nums">
                {page}/{pages}
              </span>
              <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Sau
              </Button>
            </nav>
          )}
        </DataState>
      </Tabs>
    </div>
  );
}
