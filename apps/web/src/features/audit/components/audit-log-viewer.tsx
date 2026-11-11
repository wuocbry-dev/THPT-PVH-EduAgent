"use client";

import { AUDIT_CHANNEL_NAMES, AUDIT_CHANNELS, type AuditFiltersDto, type AuditLogDto } from "@pvh/shared";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { getAuditFilters, listAuditLogs, type AuditFilters } from "../api/audit-api";
import { Button, DateTimeInput, errorClass, ErrorState, Input, Select, Skeleton, Table } from "@/shared/ui";

const EMPTY: AuditFilters = { userId: "", channel: "", action: "", from: "", to: "" };
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// F16 – nhật ký hoạt động: lọc, xem payload JSON, phân trang theo con trỏ ("Tải thêm").
export function AuditLogViewer() {
  const [draft, setDraft] = useState(EMPTY);
  // Bộ lọc đang áp dụng (chỉ đổi khi bấm Lọc để không gọi API theo từng phím gõ).
  const [filters, setFilters] = useState(EMPTY);
  const [options, setOptions] = useState<AuditFiltersDto>({ users: [], actions: [] });
  const [items, setItems] = useState<AuditLogDto[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    getAuditFilters()
      .then((data) => current && setOptions(data))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    listAuditLogs(filters)
      .then((page) => {
        if (!current) return;
        setItems(page.items);
        setNextCursor(page.nextCursor);
        setLoadError(null);
      })
      .catch((err) => current && setLoadError(errorText(err)));
    return () => {
      current = false;
    };
  }, [filters]);

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await listAuditLogs(filters, nextCursor);
      setItems((cur) => [...(cur ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  }

  const set = (patch: Partial<AuditFilters>) => setDraft((d) => ({ ...d, ...patch }));
  const label = "space-y-1 text-xs";

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setItems(null);
          setFilters(draft);
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className={label}>
          <span className="block">Người dùng</span>
          <Select value={draft.userId} onChange={(e) => set({ userId: e.target.value })} className="w-auto">
            <option value="">Tất cả</option>
            {options.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </label>
        <label className={label}>
          <span className="block">Kênh</span>
          <Select value={draft.channel} onChange={(e) => set({ channel: e.target.value })} className="w-auto">
            <option value="">Tất cả</option>
            {AUDIT_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {AUDIT_CHANNEL_NAMES[c]}
              </option>
            ))}
          </Select>
        </label>
        <label className={label}>
          <span className="block">Action (gõ một phần tên)</span>
          <Input
            list="audit-actions"
            value={draft.action}
            onChange={(e) => set({ action: e.target.value })}
            placeholder="vd. post. hoặc agent:"
            maxLength={80}
            className="w-52"
          />
          <datalist id="audit-actions">
            {options.actions.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <label className={label}>
          <span className="block">Từ</span>
          <DateTimeInput aria-label="Từ" value={draft.from} onValueChange={(from) => set({ from })} />
        </label>
        <label className={label}>
          <span className="block">Đến</span>
          <DateTimeInput aria-label="Đến" value={draft.to} onValueChange={(to) => set({ to })} />
        </label>
        <Button type="submit" >
          Lọc
        </Button>
        <Button
          
          onClick={() => {
            setDraft(EMPTY);
            setItems(null);
            setFilters(EMPTY);
          }}
          variant="secondary"
        >
          Xóa lọc
        </Button>
      </form>

      {error && <p className={errorClass}>{error}</p>}
      {loadError && <ErrorState message={loadError} onRetry={() => setFilters((f) => ({ ...f }))} />}
      {items === null && !error && !loadError && <Skeleton />}

      {items && (
        <>
          <Table className="min-w-[48rem]">
            <thead className="border-b border-border">
              <tr>
                <th className="py-2 pr-4">Thời gian</th>
                <th className="py-2 pr-4">Người dùng</th>
                <th className="py-2 pr-4">Kênh</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Đối tượng</th>
                <th className="py-2 pr-4">IP</th>
                <th className="py-2">Kết quả / chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((row) => {
                const payload = row.payload as { ok?: boolean; error?: string } | null;
                const failed = payload?.ok === false;
                return (
                  <tr key={row.id} className="align-top">
                    <td className="whitespace-nowrap py-2 pr-4">{formatDateTime(row.createdAt)}</td>
                    <td className="py-2 pr-4">{row.userName ?? <span className="text-muted">—</span>}</td>
                    <td className="py-2 pr-4">
                      {AUDIT_CHANNEL_NAMES[row.channel as keyof typeof AUDIT_CHANNEL_NAMES] ?? row.channel}
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs">{row.action}</td>
                    <td className="py-2 pr-4 text-xs">{row.targetType ? `${row.targetType} #${row.targetId ?? "?"}` : "—"}</td>
                    <td className="py-2 pr-4 font-mono text-xs">{row.ip ?? "—"}</td>
                    <td className="py-2">
                      <span className={failed ? "font-semibold text-danger" : "text-success"}>
                        {failed ? "Lỗi" : "Thành công"}
                      </span>
                      {failed && payload?.error && <span className="block text-xs text-danger">{payload.error}</span>}
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs underline">Payload JSON</summary>
                        <pre className="mt-1 max-w-md overflow-x-auto rounded-xl bg-surface-muted p-2 text-xs">
                          {JSON.stringify(row.payload, null, 2)}
                        </pre>
                      </details>
                    </td>
                  </tr>
                );
              })}
              {items.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-4 text-muted">
                    Không có bản ghi phù hợp.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
          <div className="flex items-center gap-4 text-sm">
            <span className="text-muted">Đang hiển thị {items.length} bản ghi mới nhất theo bộ lọc</span>
            {nextCursor ? (
              <Button
                
                onClick={loadMore}
                disabled={loadingMore}
                variant="secondary" size="sm"
 >
                {loadingMore ? "Đang tải…" : "Tải thêm"}
              </Button>
            ) : (
              items.length > 0 && <span className="text-muted">Đã hết.</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
