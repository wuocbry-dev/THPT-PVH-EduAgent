"use client";

import {
  LIBRARY_COPYRIGHT_RULES,
  LIBRARY_SOURCE_KIND_NAMES,
  LIBRARY_SOURCE_KINDS,
  LIBRARY_SOURCE_NOTE,
  LIBRARY_STORE_LEVEL_NAMES,
  LIBRARY_STORE_LEVELS,
  SOURCE_HEALTH_NAMES,
  type LibrarySourceDto,
  type LibrarySourceKind,
  type LibraryStoreLevel,
} from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, Checkbox, Dialog, EmptyState, errorClass, ErrorState, Field, Input, Select, Skeleton, Textarea, useConfirm, useToast } from "@/shared/ui";
import { deleteSource, listSources, saveSource } from "../api/library-api";

// Bước 44: danh sách nguồn được phép của trợ lý tìm tài liệu (thủ thư, BGH). Nhà trường chịu trách nhiệm đối chiếu giấy
// phép từng nguồn; nguồn chỉ cho liên kết thì trợ lý không bao giờ lưu tệp.
export function LibrarySources() {
  const list = useData(listSources, undefined);
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<LibrarySourceDto | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(s: LibrarySourceDto) {
    setError(null);
    try {
      await saveSource(s.id, { ...s, enabled: !s.enabled });
      toast.success(s.enabled ? `Đã tắt nguồn ${s.name}` : `Đã bật nguồn ${s.name}`);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(s: LibrarySourceDto) {
    if (!(await confirm({ title: `Xoá nguồn ${s.name}?`, message: "Nguồn đã có đề xuất thì không xoá được (hãy tắt nguồn).", confirmLabel: "Xoá", tone: "danger" }))) return;
    setError(null);
    try {
      await deleteSource(s.id);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="space-y-4">
      <Alert tone="warning" title="Nhà trường kiểm giấy phép từng nguồn">
        {LIBRARY_SOURCE_NOTE}
      </Alert>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
        <li>{LIBRARY_COPYRIGHT_RULES.file}</li>
        <li>{LIBRARY_COPYRIGHT_RULES.link}</li>
        <li>{LIBRARY_COPYRIGHT_RULES.never}</li>
      </ul>
      <div className="flex justify-end">
        <Button onClick={() => setEditing("new")}>Thêm nguồn</Button>
      </div>
      {error && <p className={errorClass}>{error}</p>}
      {list.error ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <Skeleton variant="lines" />
      ) : list.data.length === 0 ? (
        <EmptyState>Chưa có nguồn nào. Thêm trang Bộ/Sở GD&amp;ĐT, kho học liệu mở hoặc kho tác phẩm hết bảo hộ.</EmptyState>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
          {list.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 p-3">
              <span className="min-w-0 flex-1 break-words">
                <span className="font-medium">{s.name}</span> <span className="text-sm text-muted">{s.domain}</span>
                <span className="block text-xs text-muted">
                  {LIBRARY_SOURCE_KIND_NAMES[s.kind]} · {s.license}
                  {s.catalogUrls.length > 0 && ` · ${s.catalogUrls.length} trang danh mục`} · {s.candidates} đề xuất · sửa {formatDate(s.updatedAt)}
                </span>
                {s.note && <span className="block text-xs text-warning">{s.note}</span>}
                <SourceHealthLine source={s} />
              </span>
              <HealthBadge source={s} />
              <Badge tone={s.maxLevel === "FILE" ? "primary" : "neutral"}>{LIBRARY_STORE_LEVEL_NAMES[s.maxLevel]}</Badge>
              <Badge tone={s.enabled ? "success" : "neutral"}>{s.enabled ? "Đang bật" : "Đang tắt"}</Badge>
              <span className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => toggle(s)}>
                  {s.enabled ? "Tắt" : "Bật"}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setEditing(s)}>
                  Sửa
                </Button>
                <Button size="sm" variant="ghost" onClick={() => remove(s)}>
                  Xoá
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <SourceDialog
          source={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

// Bước 45 – sức khoẻ nguồn (ghi cuối mỗi lượt tìm): Đọc được / Lỗi N lần gần nhất / Chưa dùng. Lỗi từ 5 lần liên tiếp thì
// cảnh báo nổi bật; không tự tắt nguồn (thủ thư quyết định).
function HealthBadge({ source: s }: { source: LibrarySourceDto }) {
  const h = s.health;
  if (h.status === "OK") return <Badge tone="success">{SOURCE_HEALTH_NAMES.OK}</Badge>;
  if (h.status === "UNUSED") return <Badge tone="neutral">{SOURCE_HEALTH_NAMES.UNUSED}</Badge>;
  return <Badge tone={h.warning ? "danger" : "warning"}>{h.failStreak > 0 ? `Lỗi ${h.failStreak} lần gần nhất` : SOURCE_HEALTH_NAMES.FAILING}</Badge>;
}

function SourceHealthLine({ source: s }: { source: LibrarySourceDto }) {
  const h = s.health;
  const needsStart = s.catalogUrls.length === 0 || h.status === "FAILING";
  return (
    <>
      <span className="block text-xs text-muted">
        30 ngày: {h.proposals30d} đề xuất{h.approvalRate30d !== null ? ` · duyệt ${Math.round(h.approvalRate30d * 100)}%` : ""}
        {h.lastOkAt ? ` · đọc được gần nhất ${formatDateTime(h.lastOkAt)}` : " · chưa lượt nào đọc được"}
      </span>
      {h.status === "FAILING" && h.lastError && (
        <span className={`block text-xs ${h.warning ? "text-danger" : "text-warning"}`}>
          {h.warning ? `Lỗi liên tục ${h.failStreak} lần – kiểm tra địa chỉ nguồn. ` : ""}Lỗi gần nhất{h.lastFailAt ? ` (${formatDateTime(h.lastFailAt)})` : ""}: {h.lastError}
        </span>
      )}
      {needsStart && s.enabled && (
        <span className="block text-xs text-muted">Gợi ý: bấm Sửa để thêm trang bắt đầu (trang danh mục đề thi, văn bản…) giúp trợ lý đọc được nguồn này.</span>
      )}
    </>
  );
}

function SourceDialog({ source, onClose, onSaved }: { source: LibrarySourceDto | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(source?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await saveSource(source?.id ?? null, {
        domain: String(data.get("domain") ?? "").trim(),
        name: String(data.get("name") ?? "").trim(),
        kind: String(data.get("kind")) as LibrarySourceKind,
        maxLevel: String(data.get("maxLevel")) as LibraryStoreLevel,
        license: String(data.get("license") ?? "").trim(),
        catalogUrls: String(data.get("catalogUrls") ?? "")
          .split(/\s+/)
          .map((u) => u.trim())
          .filter(Boolean),
        enabled,
        note: String(data.get("note") ?? "").trim() || null,
      });
      toast.success("Đã lưu nguồn");
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={source ? `Sửa nguồn: ${source.name}` : "Thêm nguồn"}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Huỷ
          </Button>
          <Button type="submit" form="source-form" loading={busy}>
            Lưu
          </Button>
        </>
      }
    >
      <form id="source-form" onSubmit={submit} className="space-y-3">
        <Field label="Tên miền" hint="Ví dụ moet.gov.vn (không có https://). Trợ lý nhận cả tên miền con, không nhận tên miền khác." required>
          {(p) => (
            <Input {...p} name="domain" required maxLength={253} defaultValue={source?.domain ?? ""} />
          )}
        </Field>
        <Field label="Tên hiển thị" required>
          {(p) => (
            <Input {...p} name="name" required maxLength={120} defaultValue={source?.name ?? ""} />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Loại nguồn">
            {(p) => (
              <Select {...p} name="kind" defaultValue={source?.kind ?? "GOVERNMENT"}>
                {LIBRARY_SOURCE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {LIBRARY_SOURCE_KIND_NAMES[k]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Mức lưu tối đa">
            {(p) => (
              <Select {...p} name="maxLevel" defaultValue={source?.maxLevel ?? "LINK"}>
                {LIBRARY_STORE_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {LIBRARY_STORE_LEVEL_NAMES[l]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Giấy phép / điều khoản của nguồn" required>
          {(p) => (
            <Input {...p} name="license" required minLength={5} maxLength={500} defaultValue={source?.license ?? ""} />
          )}
        </Field>
        <Field label="Trang danh mục (mỗi dòng một địa chỉ https thuộc tên miền này)" hint="Trợ lý đọc các trang này khi không có tìm kiếm web.">
          {(p) => (
            <Textarea {...p} name="catalogUrls" rows={3} defaultValue={source?.catalogUrls.join("\n") ?? ""} />
          )}
        </Field>
        <Field label="Ghi chú">
          {(p) => (
            <Input {...p} name="note" maxLength={500} defaultValue={source?.note ?? ""} />
          )}
        </Field>
        <Checkbox label="Đang bật (trợ lý được tìm ở nguồn này)" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {error && <p className={errorClass}>{error}</p>}
      </form>
    </Dialog>
  );
}
