"use client";

import { CONTACT_STATUS_NAMES, CONTACT_STATUSES, type ContactDto, type ContactStatus } from "@pvh/shared";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { CONTACTS_PAGE_SIZE, listContacts, updateContactStatus, type ContactList } from "../api/contacts-api";
import { Button, EmptyState, errorClass, ErrorState, Select, Skeleton } from "@/shared/ui";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Quản trị: xem liên hệ gửi từ website và đổi trạng thái (Mới → Đã xem → Đã xử lý).
export function ContactManager() {
  const [status, setStatus] = useState<ContactStatus | "">("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ContactList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    listContacts({ status, page })
      .then((data) => {
        if (!current) return;
        setResult(data);
        setLoadError(null);
      })
      .catch((err) => current && setLoadError(errorText(err)));
    return () => {
      current = false;
    };
  }, [status, page, version]);

  async function changeStatus(contact: ContactDto, next: ContactStatus) {
    setError(null);
    try {
      const updated = await updateContactStatus(contact.id, next);
      setResult((cur) => cur && { ...cur, items: cur.items.map((c) => (c.id === updated.id ? updated : c)) });
    } catch (err) {
      setError(errorText(err));
    }
  }

  const totalPages = result ? Math.max(1, Math.ceil(result.total / CONTACTS_PAGE_SIZE)) : 1;

  return (
    <div className="space-y-4">
      <Select
        value={status}
        onChange={(e) => {
          setStatus(e.target.value as ContactStatus | "");
          setPage(1);
        }}
        className="w-auto"
        aria-label="Lọc theo trạng thái"
      >
        <option value="">Mọi trạng thái</option>
        {CONTACT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {CONTACT_STATUS_NAMES[s]}
          </option>
        ))}
      </Select>

      {error && <p className={errorClass}>{error}</p>}
      {loadError && <ErrorState message={loadError} onRetry={() => setVersion((v) => v + 1)} />}
      {result === null && !error && <Skeleton />}

      {result && (
        <>
          <ul className="space-y-3">
            {result.items.map((contact) => (
              <li key={contact.id} className="space-y-2 rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">{contact.subject}</h2>
                  <Select
                    value={contact.status}
                    onChange={(e) => changeStatus(contact, e.target.value as ContactStatus)}
                    className="w-auto"
                    aria-label={`Trạng thái liên hệ ${contact.subject}`}
                  >
                    {CONTACT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {CONTACT_STATUS_NAMES[s]}
                      </option>
                    ))}
                  </Select>
                </div>
                <p className="text-xs text-muted">
                  {contact.fullName} · {contact.email ?? "không có email"} · {contact.phone ?? "không có số điện thoại"} ·{" "}
                  {formatDateTime(contact.createdAt)}
                </p>
                {/* Hiển thị dạng văn bản thuần, giữ xuống dòng. */}
                <p className="whitespace-pre-wrap text-sm">{contact.message}</p>
              </li>
            ))}
            {result.items.length === 0 && (
              <li>
                <EmptyState title="Không có liên hệ nào.">Liên hệ khách gửi từ trang Liên hệ sẽ hiện ở đây.</EmptyState>
              </li>
            )}
          </ul>
          <div className="flex items-center gap-4 text-sm">
            <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} variant="ghost">
              Trang trước
            </Button>
            <span>
              Trang {page}/{totalPages} · {result.total} liên hệ
            </span>
            <Button
              
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              variant="ghost"
            >
              Trang sau
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
