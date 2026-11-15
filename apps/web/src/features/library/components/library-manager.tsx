"use client";

import {
  LIBRARY_HIDDEN_REASON_NAMES,
  LIBRARY_INDEX_STATUS_NAMES,
  LIBRARY_REPORT_REASON_NAMES,
  LIBRARY_KIND_NAMES,
  LIBRARY_SOURCE_NAMES,
  LIBRARY_STATUS_NAMES,
  LIBRARY_STATUSES,
  type LibraryItemDto,
  type LibraryStatus,
} from "@pvh/shared";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  deleteCategory,
  deleteItem,
  getFormOptions,
  getStats,
  listCategories,
  listReports,
  listSubmissions,
  reindexItem,
  reviewItem,
  saveCategory,
} from "../api/library-api";
import { itemPath } from "./library-card";
import { LibraryItemForm } from "./library-item-form";
import { previewItem, smallButton, StatusBadge } from "./library-submissions";
import { Button, Dialog, EmptyState, errorClass, ErrorState, Input, Select, Skeleton, Tabs, useConfirm, usePrompt } from "@/shared/ui";

export type LibraryTab = "duyet" | "kho" | "danh-muc" | "thong-ke";
const TAB_NAMES: Record<LibraryTab, string> = { duyet: "Hàng chờ duyệt", kho: "Kho tài liệu", "danh-muc": "Danh mục", "thong-ke": "Thống kê" };

// Quản lý thư viện số (thủ thư, BGH – library:manage): hàng chờ duyệt, kho tài liệu (sửa, ẩn, xoá), danh mục, thống kê lượt.
// Cổng thủ thư mở từng phần ở trang riêng (`tabs` một mục); cổng BGH gộp cả bốn thành thẻ.
export function LibraryManager({ tabs = ["duyet", "kho", "danh-muc", "thong-ke"] }: { tabs?: LibraryTab[] }) {
  const [tab, setTab] = useState<LibraryTab>(tabs[0]);
  return (
    <div className="space-y-4">
      {tabs.length > 1 && (
        <Tabs label="Thư viện số" items={tabs.map((t) => ({ id: t, label: TAB_NAMES[t] }))} value={tab} onChange={setTab} />
      )}
      {tab === "duyet" && <ReviewQueue />}
      {tab === "kho" && <Catalog />}
      {tab === "danh-muc" && <Categories />}
      {tab === "thong-ke" && <Stats />}
    </div>
  );
}

const queueQuery = { scope: "all" as const, status: "PENDING_REVIEW" as const };

function ReviewQueue() {
  const promptFor = usePrompt();
  const list = useData(listSubmissions, queueQuery);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function act(item: LibraryItemDto, action: "approve" | "reject") {
    const reason =
      action === "reject"
        ? await promptFor({ title: `Từ chối "${item.title}"`, label: "Lý do từ chối", hint: "Người gửi sẽ thấy lý do này.", kind: "textarea", required: true, confirmLabel: "Từ chối", tone: "danger" })
        : undefined;
    if (action === "reject" && !reason) return;
    setError(null);
    try {
      await reviewItem(item.id, action, reason ?? undefined);
      setMessage(action === "approve" ? `Đã duyệt đăng "${item.title}".` : `Đã từ chối "${item.title}".`);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (list.error) return <ErrorState message={list.error} onRetry={list.reload} />;
  if (!list.data) return <Skeleton />;
  return (
    <div className="space-y-3">
      {message && <p className="text-sm text-success">{message}</p>}
      {error && <p className={errorClass}>{error}</p>}
      {list.data.length === 0 ? (
        <EmptyState>Không có tài liệu nào chờ duyệt.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {list.data.map((item) => (
            <li key={item.id} className="space-y-2 rounded-2xl bg-surface border border-border p-3">
              <p className="font-medium">{item.title}</p>
              <p className="text-sm text-muted">
                {LIBRARY_KIND_NAMES[item.kind]} · {item.categoryName} · Dành cho: {item.audienceLabel}
                {item.allowDownload && " · cho tải về"}
              </p>
              <p className="text-sm">
                <span className="text-muted">Người gửi:</span> {item.submittedByName} · {formatDateTime(item.updatedAt)}
              </p>
              <p className="text-sm">
                <span className="text-muted">Nguồn:</span> {LIBRARY_SOURCE_NAMES[item.source]} – {item.license}
              </p>
              {item.description && <p className="line-clamp-3 text-sm text-muted">{item.description}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => previewItem(item.id).catch((err) => setError(errorText(err)))}>
                  Xem file
                </Button>
                <Button size="sm" onClick={() => act(item, "approve")}>
                  Duyệt đăng
                </Button>
                <Button variant="secondary" size="sm" onClick={() => act(item, "reject")}>
                  Từ chối
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Catalog() {
  const ask = useConfirm();
  const options = useData(getFormOptions, undefined);
  // Bước 44: "Bị tự ẩn" = tài liệu tự ẩn vì link chết, nguồn đổi tệp, hết hiệu lực hoặc nhiều người báo.
  const [query, setQuery] = useState<{ scope: "all"; status: LibraryStatus | ""; q: string; hidden?: boolean }>({ scope: "all", status: "", q: "" });
  const [reportsOf, setReportsOf] = useState<LibraryItemDto | null>(null);
  const list = useData(listSubmissions, query);
  const [editing, setEditing] = useState<LibraryItemDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (editing && options.data) {
    return (
      <LibraryItemForm
        options={options.data}
        item={editing}
        onSaved={() => {
          setEditing(null);
          list.reload();
        }}
        onCancel={() => setEditing(null)}
      />
    );
  }
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const status = String(data.get("status"));
          setQuery(
            status === "HIDDEN"
              ? { scope: "all", status: "", q: String(data.get("q")).trim(), hidden: true }
              : { scope: "all", status: status as LibraryStatus | "", q: String(data.get("q")).trim() },
          );
        }}
      >
        <Input name="q" type="search" placeholder="Tìm theo tên, tác giả" defaultValue={query.q} className="sm:w-64" />
        <Select name="status" defaultValue={query.hidden ? "HIDDEN" : query.status} className="sm:w-48">
          <option value="">Mọi trạng thái</option>
          <option value="HIDDEN">Bị tự ẩn</option>
          {LIBRARY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {LIBRARY_STATUS_NAMES[s]}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary" size="sm">
          Lọc
        </Button>
      </form>
      {error && <p className={errorClass}>{error}</p>}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {!list.data ? (
        <Skeleton />
      ) : list.data.length === 0 ? (
        <EmptyState>Không có tài liệu nào.</EmptyState>
      ) : (
        <ul className="divide-y divide-border rounded-2xl bg-surface border border-border">
          {list.data.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 p-3">
              <StatusBadge status={item.status} />
              <span className="min-w-0 flex-1 break-words">
                <span className="font-medium">{item.title}</span>{" "}
                <span className="text-xs text-muted">
                  {LIBRARY_KIND_NAMES[item.kind]} · {item.audienceLabel} · {item.viewCount} lượt · {item.submittedByName}
                  {item.origin === "AI_SCOUT" && " · Trợ lý thư viện tìm"}
                  {item.kind === "PDF" && item.hasFile && item.status === "PUBLISHED" && (
                    <>
                      {" · "}
                      <span className={item.indexStatus === "READY" ? undefined : "text-warning"}>
                        {LIBRARY_INDEX_STATUS_NAMES[item.indexStatus]}
                        {item.indexStatus === "READY" && item.indexPages ? ` (${item.indexPages} trang)` : ""}
                      </span>
                    </>
                  )}
                </span>
                {item.hiddenReason && (
                  <span className="block text-xs text-danger">
                    Tự ẩn{item.hiddenAt ? ` lúc ${formatDateTime(item.hiddenAt)}` : ""}: {LIBRARY_HIDDEN_REASON_NAMES[item.hiddenReason]}. Kiểm tra rồi bấm Hiện lại hoặc Xoá.
                  </span>
                )}
              </span>
              <span className="flex flex-wrap gap-2">
                {item.reportCount > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setReportsOf(item)}>
                    Báo cáo ({item.reportCount})
                  </Button>
                )}
                {item.status === "PUBLISHED" && (
                  <Link href={itemPath(item.slug)} className={smallButton}>
                    Xem
                  </Link>
                )}
                <Button variant="secondary" size="sm" onClick={() => setEditing(item)}>
                  Sửa
                </Button>
                {item.status === "PUBLISHED" && (
                  <Button variant="secondary" size="sm" onClick={() => run(() => reviewItem(item.id, "archive"))}>
                    Ẩn
                  </Button>
                )}
                {item.status === "ARCHIVED" && (
                  <Button variant="secondary" size="sm" onClick={() => run(() => reviewItem(item.id, "restore"))}>
                    Hiện lại
                  </Button>
                )}
                {item.kind === "PDF" && item.hasFile && item.status === "PUBLISHED" && item.indexStatus !== "PENDING" && (
                  <Button variant="secondary" size="sm" onClick={() => run(() => reindexItem(item.id))}>
                    Lập chỉ mục lại
                  </Button>
                )}
                <Button
                  
                  variant="secondary" size="sm"
                  onClick={async () => (await ask(`Xoá hẳn "${item.title}" và file của nó?`)) && run(() => deleteItem(item.id))}
                >
                  Xoá
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ReportsDialog item={reportsOf} onClose={() => setReportsOf(null)} />
    </div>
  );
}

const loadReports = (id: string) => (id ? listReports(id) : Promise.resolve([]));

// Báo cáo có vấn đề của một tài liệu (không có tên người báo; ghi chú chỉ người quản lý xem).
function ReportsDialog({ item, onClose }: { item: LibraryItemDto | null; onClose: () => void }) {
  const reports = useData(loadReports, item?.id ?? "");
  return (
    <Dialog open={!!item} onClose={onClose} title={item ? `Báo cáo: ${item.title}` : "Báo cáo"} size="md">
      {reports.error ? (
        <ErrorState message={reports.error} onRetry={reports.reload} />
      ) : !reports.data ? (
        <Skeleton />
      ) : reports.data.length === 0 ? (
        <EmptyState>Chưa có báo cáo nào.</EmptyState>
      ) : (
        <ul className="space-y-2 text-sm">
          {reports.data.map((r) => (
            <li key={r.id} className="rounded-xl border border-border p-2">
              <span className="font-medium">{LIBRARY_REPORT_REASON_NAMES[r.reason]}</span>
              <span className="text-xs text-muted">
                {" "}
                · {r.staff ? "Giáo viên/nhân sự" : "Học sinh"} · {formatDateTime(r.createdAt)}
              </span>
              {r.note && <p className="mt-1 whitespace-pre-line">{r.note}</p>}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function Categories() {
  const ask = useConfirm();
  const list = useData(listCategories, undefined);
  const [editing, setEditing] = useState<string | null>(null); // id, "new" hoặc null
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError(null);
    try {
      await saveCategory(editing === "new" ? null : editing, {
        name: String(data.get("name")).trim(),
        slug: String(data.get("slug")).trim() || undefined,
        parentId: String(data.get("parentId")) || null,
        sortOrder: Number(data.get("sortOrder") || 0),
      });
      setEditing(null);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await deleteCategory(id);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (list.error) return <ErrorState message={list.error} onRetry={list.reload} />;
  if (!list.data) return <Skeleton />;
  const current = list.data.find((c) => c.id === editing);
  const roots = list.data.filter((c) => !c.parentId && c.id !== editing);
  return (
    <div className="space-y-3">
      {error && <p className={errorClass}>{error}</p>}
      {editing ? (
        <form key={editing} onSubmit={onSubmit} className="grid gap-2 rounded-2xl bg-surface border border-border p-3 sm:grid-cols-2">
          <Input name="name" required maxLength={100} placeholder="Tên danh mục" defaultValue={current?.name} />
          <Input name="slug" maxLength={120} placeholder="Đường dẫn (để trống: tự tạo)" defaultValue={current?.slug} />
          <Select name="parentId" defaultValue={current?.parentId ?? ""} >
            <option value="">Danh mục gốc</option>
            {roots.map((c) => (
              <option key={c.id} value={c.id}>
                Thuộc: {c.name}
              </option>
            ))}
          </Select>
          <Input name="sortOrder" type="number" min={0} max={1000} defaultValue={current?.sortOrder ?? 0} aria-label="Thứ tự" />
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" >
              Lưu
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setEditing(null)}>
              Huỷ
            </Button>
          </div>
        </form>
      ) : (
        <Button onClick={() => setEditing("new")}>
          + Danh mục mới
        </Button>
      )}
      <ul className="divide-y divide-border rounded-2xl bg-surface border border-border">
        {list.data.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 p-3">
            <span className="min-w-0 flex-1">
              {c.parentId && "— "}
              {c.name} <span className="text-xs text-muted">/{c.slug} · {c.itemCount} tài liệu</span>
            </span>
            <Button variant="secondary" size="sm" onClick={() => setEditing(c.id)}>
              Sửa
            </Button>
            <Button variant="secondary" size="sm" onClick={async () => (await ask(`Xoá danh mục "${c.name}"?`)) && remove(c.id)}>
              Xoá
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stats() {
  const { data, error, reload } = useData(getStats, undefined);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Skeleton />;
  const tiles: [string, number][] = [
    ["Hôm nay", data.views.today],
    ["Hôm qua", data.views.yesterday],
    ["Tháng này", data.views.thisMonth],
    ["Tháng trước", data.views.lastMonth],
    ["Tổng lượt đọc", data.views.total],
  ];
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="font-semibold">Lượt đọc, nghe, xem</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {tiles.map(([label, value]) => (
            <div key={label} className="rounded-2xl bg-surface border border-border p-3">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-2xl font-bold tabular-nums">{value.toLocaleString("vi-VN")}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted">Mỗi người mở lại cùng một tài liệu trong 30 phút chỉ tính một lượt. Ngày tính theo giờ Việt Nam.</p>
      </section>
      <p className="text-sm">
        {data.items.published} tài liệu đã đăng · {data.items.pending} chờ duyệt · {data.items.total} tài liệu trong kho
      </p>
      <section className="space-y-2">
        <h2 className="font-semibold">Đọc nhiều nhất</h2>
        {data.top.length === 0 ? (
          <EmptyState>Chưa có lượt đọc nào.</EmptyState>
        ) : (
          <ol className="list-decimal space-y-1 pl-6 text-sm">
            {data.top.map((t) => (
              <li key={t.id}>
                <Link href={itemPath(t.slug)} className="underline">
                  {t.title}
                </Link>{" "}
                <span className="text-muted">– {t.views.toLocaleString("vi-VN")} lượt</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
