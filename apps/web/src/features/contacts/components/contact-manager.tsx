"use client";

import { CONTACT_REPLY_MAX, CONTACT_STATUS_NAMES, CONTACT_STATUSES, type ContactDto, type ContactStatus } from "@pvh/shared";
import { useEffect, useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { CONTACTS_PAGE_SIZE, listContacts, replyContact, updateContactStatus, type ContactList } from "../api/contacts-api";
import { Badge, Button, EmptyState, errorClass, ErrorState, Select, Skeleton, Textarea, useToast } from "@/shared/ui";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Trả lời một liên hệ: có email thì gửi thư (qua máy chủ thư của trường); chỉ có số điện thoại thì gọi lại rồi ghi chú cuộc gọi.
function ReplyBox({ contact, onDone }: { contact: ContactDto; onDone: (c: ContactDto) => void }) {
  const toast = useToast();
  const [channel, setChannel] = useState<"EMAIL" | "PHONE">(contact.email ? "EMAIL" : "PHONE");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const updated = await replyContact(contact.id, channel, body);
      setBody("");
      toast.success(channel === "EMAIL" ? `Đã gửi thư trả lời tới ${contact.email}` : "Đã lưu ghi chú cuộc gọi");
      onDone(updated);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="font-medium">Cách trả lời</span>
          <Select value={channel} onChange={(e) => setChannel(e.target.value as "EMAIL" | "PHONE")} className="w-auto">
            {contact.email && <option value="EMAIL">Gửi email tới {contact.email}</option>}
            {contact.phone && <option value="PHONE">Ghi chú cuộc gọi tới {contact.phone}</option>}
          </Select>
        </label>
      </div>
      {!contact.email && contact.phone && (
        <p className="text-sm text-muted">Người gửi không để email: hãy gọi lại số {contact.phone} rồi ghi chú nội dung cuộc gọi.</p>
      )}
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={4}
        maxLength={CONTACT_REPLY_MAX}
        required
        aria-label="Nội dung trả lời"
        placeholder={channel === "EMAIL" ? "Nội dung thư trả lời…" : "Nội dung đã trao đổi qua điện thoại…"}
      />
      {error && <p className={errorClass}>{error}</p>}
      <Button type="submit" size="sm" disabled={pending || !body.trim()}>
        {pending ? "Đang gửi…" : channel === "EMAIL" ? "Gửi thư trả lời" : "Lưu ghi chú"}
      </Button>
    </form>
  );
}

// Xem liên hệ gửi từ website, trả lời (email hoặc ghi chú cuộc gọi) và đổi trạng thái. Thư rác (lọc tự động) chỉ hiện khi
// chọn lọc "Thư rác".
export function ContactManager() {
  const [status, setStatus] = useState<ContactStatus | "">("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ContactList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [replying, setReplying] = useState<string | null>(null);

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

  const replace = (updated: ContactDto) =>
    setResult((cur) => cur && { ...cur, items: cur.items.map((c) => (c.id === updated.id ? updated : c)) });

  async function changeStatus(contact: ContactDto, next: ContactStatus) {
    setError(null);
    try {
      replace(await updateContactStatus(contact.id, next));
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
        <option value="">Mọi trạng thái (trừ thư rác)</option>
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
                {contact.replies.length > 0 && (
                  <ul className="space-y-2 border-l-2 border-primary-soft-border pl-3">
                    {contact.replies.map((r) => (
                      <li key={r.id} className="text-sm">
                        <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                          <span>
                            {r.channel === "EMAIL" ? "Thư trả lời" : "Ghi chú cuộc gọi"} · {r.authorName} · {formatDateTime(r.createdAt)}
                          </span>
                          {r.sentOk === false && <Badge tone="danger">Gửi thư lỗi</Badge>}
                        </p>
                        <p className="whitespace-pre-wrap">{r.body}</p>
                        {r.error && <p className="text-xs text-danger">{r.error}</p>}
                      </li>
                    ))}
                  </ul>
                )}
                {contact.status !== "SPAM" && (contact.email || contact.phone) && (
                  <div className="space-y-2">
                    <Button size="sm" variant="secondary" onClick={() => setReplying(replying === contact.id ? null : contact.id)}>
                      {replying === contact.id ? "Đóng" : contact.email ? "Trả lời" : "Ghi chú cuộc gọi"}
                    </Button>
                    {replying === contact.id && (
                      <ReplyBox
                        contact={contact}
                        onDone={(c) => {
                          replace(c);
                          setReplying(null);
                        }}
                      />
                    )}
                  </div>
                )}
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
            <Button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} variant="ghost">
              Trang sau
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
