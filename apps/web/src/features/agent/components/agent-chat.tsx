"use client";

import { AGENT_DOCUMENTS_PER_CHAT, type AgentActionDto, type PrivateFileDto } from "@pvh/shared";
import { X } from "lucide-react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { env } from "@/shared/config/env";
import { formatBytes, uploadPrivateFile } from "@/shared/lib/private-upload";
import { listPendingActions } from "../api/agent-actions-api";
import { sendAgentMessage } from "../api/send-agent-message";
import { ActionCard } from "./action-card";
import { Button, FileInput, Input, Select } from "@/shared/ui";

type ChatLine =
  | { role: "user" | "agent" | "error"; text: string }
  | { role: "action"; action: AgentActionDto };

// Chỉ hiện khi chạy dev (NEXT_PUBLIC_DEV_AUTH=true, API bật DEV_AUTH=true).
const DEV_USERS = [
  { email: "", label: "Tài khoản đang đăng nhập" },
  { email: "bgh@pvh.edu.vn", label: "Ban giám hiệu" },
  { email: "bientap@pvh.edu.vn", label: "Biên tập viên" },
  { email: "gv.toan@pvh.edu.vn", label: "Giáo viên" },
];

export function AgentChat() {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [input, setInput] = useState("");
  const [devUserEmail, setDevUserEmail] = useState(DEV_USERS[0].email);
  const [pending, setPending] = useState(false);
  // Bước 39: tài liệu gửi kèm (kho riêng tư), tối đa AGENT_DOCUMENTS_PER_CHAT mỗi lượt.
  const [documents, setDocuments] = useState<PrivateFileDto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fileKey, setFileKey] = useState(0);

  // Mở lại trang: dựng lại thẻ xác nhận cho các hành động còn chờ (vd. đề xuất từ Telegram hoặc lượt chat trước).
  useEffect(() => {
    let current = true;
    listPendingActions()
      .then((actions) => {
        if (current && actions.length) {
          setLines((l) => [...actions.map((action) => ({ role: "action" as const, action })), ...l]);
        }
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  async function onFiles(e: ChangeEvent<HTMLInputElement>) {
    const picked = [...(e.currentTarget.files ?? [])];
    setUploadError(null);
    if (documents.length + picked.length > AGENT_DOCUMENTS_PER_CHAT) {
      setUploadError(`Mỗi lượt gửi tối đa ${AGENT_DOCUMENTS_PER_CHAT} tài liệu`);
      setFileKey((k) => k + 1);
      return;
    }
    setUploading(true);
    try {
      for (const file of picked) {
        const saved = await uploadPrivateFile(file, "AGENT_SOURCE");
        setDocuments((d) => [...d, saved]);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      setFileKey((k) => k + 1);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const message = input.trim();
    if (!message || pending || uploading) return;

    const attached = documents;
    setInput("");
    setDocuments([]);
    setLines((l) => [
      ...l,
      { role: "user", text: attached.length ? `${message}\n(Kèm: ${attached.map((d) => d.filename).join(", ")})` : message },
    ]);
    setPending(true);
    try {
      const res = await sendAgentMessage(
        { message, ...(attached.length ? { documentIds: attached.map((d) => d.id) } : {}) },
        devUserEmail || undefined,
      );
      setLines((l) => [
        ...l,
        { role: "agent", text: res.reply },
        ...res.pendingActions
          .filter((a) => !l.some((x) => x.role === "action" && x.action.id === a.id))
          .map((action) => ({ role: "action" as const, action })),
      ]);
    } catch (err) {
      setLines((l) => [...l, { role: "error", text: err instanceof Error ? err.message : String(err) }]);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {env.devAuth && (
        <label className="flex items-center gap-2 text-sm">
          Thử với vai trò
          <Select
            dense className="w-auto"
            value={devUserEmail}
            onChange={(e) => setDevUserEmail(e.target.value)}
          >
            {DEV_USERS.map((u) => (
              <option key={u.email} value={u.email}>
                {u.label}
              </option>
            ))}
          </Select>
        </label>
      )}

      <div className="min-h-64 space-y-3 rounded-2xl bg-surface border border-border p-4">
        {lines.length === 0 && (
          <p className="text-sm text-muted">Ví dụ: “Hôm nay có việc nào sắp đến hạn không?”</p>
        )}
        {lines.map((line, i) =>
          line.role === "action" ? (
            <ActionCard key={line.action.id} initial={line.action} />
          ) : (
            <p
              key={i}
              className={`whitespace-pre-wrap text-sm ${
                line.role === "user" ? "font-medium" : line.role === "error" ? "text-danger" : ""
              }`}
            >
              {line.role === "user" ? "Bạn: " : line.role === "agent" ? "Trợ lý: " : "Lỗi: "}
              {line.text}
            </p>
          ),
        )}
        {pending && <p className="text-sm text-muted">Trợ lý đang xử lý…</p>}
      </div>

      <div className="space-y-2">
        <FileInput
          key={fileKey}
          label="Tài liệu gửi kèm (tuỳ chọn)"
          buttonLabel="Chọn tài liệu"
          hint={`PDF, Word, Excel, PowerPoint; tối đa ${AGENT_DOCUMENTS_PER_CHAT} tệp. Tệp lưu riêng tư 7 ngày; trợ lý đọc được chữ của PDF và Word. Muốn đính tệp vào bài thì nói "đính kèm vào bài".`}
          accept=".pdf,.docx,.xlsx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation"
          multiple
          disabled={uploading || pending || documents.length >= AGENT_DOCUMENTS_PER_CHAT}
          onChange={onFiles}
        />
        {uploading && <p className="text-sm text-muted">Đang tải tài liệu lên…</p>}
        {uploadError && <p className="text-sm text-danger">{uploadError}</p>}
        {documents.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {documents.map((d) => (
              <li key={d.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted py-1 pr-1 pl-3 text-sm">
                {d.filename} <span className="text-muted">({formatBytes(d.size)})</span>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label={`Bỏ tài liệu ${d.filename}`}
                  onClick={() => setDocuments((all) => all.filter((x) => x.id !== d.id))}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={onSubmit} className="flex gap-2">
        <Input
          className="min-w-0 flex-1"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Nhập yêu cầu cho trợ lý…"
        />
        <Button type="submit" disabled={pending || uploading}>
          Gửi
        </Button>
      </form>
    </div>
  );
}
