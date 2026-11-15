"use client";

import {
  AGENT_DOCUMENTS_PER_CHAT,
  AGENT_FEEDBACK_REASON_NAMES,
  AGENT_FEEDBACK_REASONS,
  AGENT_TOOL_LABELS,
  ASSISTANT_PAGE_KIND_NAMES,
  assistantCommands,
  assistantSuggestions,
  STUDY_PAGE_KINDS,
  type AgentActionDto,
  type AssistantMode,
  type PrivateFileDto,
} from "@pvh/shared";
import { ExternalLink, Loader2, MessageSquarePlus, Paperclip, Send, Square, ThumbsDown, ThumbsUp, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ActionCard, listPendingActions } from "@/features/agent";
import { useAssistantPageValue } from "@/shared/lib/assistant-page";
import { formatBytes, uploadPrivateFile } from "@/shared/lib/private-upload";
import { errorText } from "@/shared/lib/use-data";
import { Button, cn, SafeMarkdown, Textarea } from "@/shared/ui";
import { MODES } from "../config";
import { useAssistantChat, type ChatMessage } from "../use-assistant-chat";

const INTERNAL_LINK = /\[([^\]\n]{1,200})\]\((\/(?![/\\])[^\s)]*)\)/g;
const ACCEPT_DOCS =
  ".pdf,.docx,.xlsx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation";

// Liên kết nội bộ trong câu trả lời → nút nhỏ "Mở" (không trùng, tối đa 4).
function internalLinks(text: string): { label: string; href: string }[] {
  const out: { label: string; href: string }[] = [];
  for (const m of text.matchAll(INTERNAL_LINK)) if (!out.some((l) => l.href === m[2])) out.push({ label: m[1], href: m[2] });
  return out.slice(0, 4);
}

export interface AssistantPanelProps {
  mode: AssistantMode;
  userId: string | null;
  permissions: readonly string[];
  variant: "page" | "drawer";
  onClose?: () => void;
  devUserEmail?: string;
  // Phần đầu riêng của trang toàn màn hình (vd. bộ chọn tài khoản thử).
  header?: ReactNode;
}

// Bước 42 – khung chat dùng chung của Trợ lý AI (nhân sự), Hỏi bài (học sinh), Hỏi nhà trường (khách): chữ chạy, nhãn tool
// đang dùng, nút Dừng, cuộc trò chuyện mới, gợi ý + lệnh nhanh "/", ngữ cảnh trang, thẻ xác nhận/kế hoạch, 👍/👎.
// Câu trả lời luôn qua SafeMarkdown (không HTML thô, chỉ liên kết nội bộ bấm được).
export function AssistantPanel({ mode, userId, permissions, variant, onClose, devUserEmail, header }: AssistantPanelProps) {
  const config = MODES[mode];
  const chat = useAssistantChat({ mode, userId, devUserEmail });
  const { page } = useAssistantPageValue();
  const [input, setInput] = useState("");
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [documents, setDocuments] = useState<PrivateFileDto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingActions, setPendingActions] = useState<AgentActionDto[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputId = useId();

  // Ngữ cảnh trang hợp với chế độ: nhân sự mọi loại, học sinh chỉ tài liệu thư viện, khách không có.
  const pageKey = page ? `${page.kind}:${page.id ?? ""}` : null;
  const usablePage = page && mode !== "public" && (mode === "staff" || STUDY_PAGE_KINDS.includes(page.kind)) && dismissed !== pageKey ? page : null;

  // Thẻ chờ xác nhận còn lại từ lượt trước / Telegram (chỉ nhân sự).
  useEffect(() => {
    if (mode !== "staff") return;
    let current = true;
    listPendingActions()
      .then((actions) => current && setPendingActions(actions))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [mode]);

  // Cuộn xuống cuối khi có chữ mới.
  const last = chat.messages.at(-1);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.messages.length, last?.text.length, chat.progress]);

  const commands = input.startsWith("/") && !input.includes(" ") ? assistantCommands(mode, permissions).filter((c) => c.command.startsWith(input.toLowerCase())) : [];
  const suggestions = assistantSuggestions(mode, permissions, usablePage?.kind ?? null);
  const shownIds = new Set(chat.messages.flatMap((m) => m.actions ?? []).map((a) => a.id));

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (commands.length > 0) {
      setInput(commands[0].template);
      return;
    }
    const text = input.trim();
    if (!text || chat.running || uploading) return;
    const attached = documents;
    setInput("");
    setDocuments([]);
    await chat.send(text, { page: usablePage ? { kind: usablePage.kind, id: usablePage.id } : null, documentIds: attached.map((d) => d.id) });
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  async function onFiles(e: ChangeEvent<HTMLInputElement>) {
    const picked = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = "";
    setUploadError(null);
    if (documents.length + picked.length > AGENT_DOCUMENTS_PER_CHAT) return setUploadError(`Mỗi lượt gửi tối đa ${AGENT_DOCUMENTS_PER_CHAT} tài liệu`);
    setUploading(true);
    try {
      for (const file of picked) {
        const saved = await uploadPrivateFile(file, "AGENT_SOURCE");
        setDocuments((d) => [...d, saved]);
      }
    } catch (err) {
      setUploadError(errorText(err));
    } finally {
      setUploading(false);
    }
  }

  const lastDone = [...chat.messages].reverse().find((m) => m.role === "assistant" && !m.streaming);

  return (
    <div className={cn("flex min-h-0 flex-col bg-surface", variant === "page" ? "h-[min(48rem,calc(100dvh-12rem))] rounded-2xl border border-border" : "h-full")}>
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{config.title}</h2>
        <Button variant="ghost" size="sm" onClick={chat.reset} disabled={chat.messages.length === 0} title="Bắt đầu cuộc trò chuyện mới">
          <MessageSquarePlus className="size-4" aria-hidden />
          <span className={variant === "drawer" ? "sr-only" : "sr-only sm:not-sr-only"}>Cuộc trò chuyện mới</span>
        </Button>
        {onClose && (
          <Button variant="ghost" size="sm" iconOnly aria-label="Đóng trợ lý" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </Button>
        )}
      </div>
      {config.notice && <p className="border-b border-border px-4 py-2 text-xs text-muted">{config.notice}</p>}
      {header}

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-surface-muted p-3">
        {pendingActions.filter((a) => !shownIds.has(a.id)).length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-muted">Đang chờ bạn xác nhận</p>
            {pendingActions
              .filter((a) => !shownIds.has(a.id))
              .map((a) => (
                <ActionCard key={a.id} initial={a} />
              ))}
          </div>
        )}
        {chat.messages.length === 0 && (
          <div className="space-y-3 text-sm text-muted">
            <p>{config.greeting}</p>
            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-2" aria-label="Gợi ý câu hỏi">
                {suggestions.map((s) => (
                  <Button key={s} variant="secondary" size="sm" onClick={() => setInput(s)}>
                    {s}
                  </Button>
                ))}
              </div>
            )}
            {mode !== "public" && <p className="text-xs">Gõ “/” để xem lệnh nhanh.</p>}
          </div>
        )}
        {chat.messages.map((m) => (
          <Message key={m.id} message={m} name={config.assistantName} feedback={config.feedback} progress={m.streaming ? chat.progress : null} onRate={chat.rate} mode={mode} />
        ))}
      </div>
      {/* Trình đọc màn hình chỉ đọc câu trả lời đã xong (không đọc từng mẩu chữ chạy). */}
      <p className="sr-only" aria-live="polite">
        {lastDone && !chat.running ? `${config.assistantName}: ${lastDone.text}` : ""}
      </p>

      <form onSubmit={submit} className="space-y-2 border-t border-border p-3">
        {usablePage && (
          <p className="flex items-center gap-2 text-xs text-muted">
            <span className="min-w-0 flex-1 truncate">
              Đang xem: {ASSISTANT_PAGE_KIND_NAMES[usablePage.kind]}
              {usablePage.title ? ` – ${usablePage.title}` : usablePage.id ? ` #${usablePage.id}` : ""}
            </span>
            <button type="button" className="rounded-lg px-1 underline underline-offset-2 hover:text-foreground" onClick={() => setDismissed(pageKey)}>
              Bỏ ngữ cảnh
            </button>
          </p>
        )}
        {commands.length > 0 && (
          <ul className="rounded-xl border border-border bg-surface p-1 text-sm" aria-label="Lệnh nhanh">
            {commands.map((c) => (
              <li key={c.command}>
                <button type="button" className="flex w-full gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-primary-soft" onClick={() => setInput(c.template)}>
                  <code className="font-semibold">{c.command}</code>
                  <span className="text-muted">{c.description}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {documents.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {documents.map((d) => (
              <li key={d.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted py-0.5 pr-1 pl-3 text-xs">
                {d.filename} <span className="text-muted">({formatBytes(d.size)})</span>
                <Button variant="ghost" size="sm" iconOnly aria-label={`Bỏ tài liệu ${d.filename}`} onClick={() => setDocuments((all) => all.filter((x) => x.id !== d.id))}>
                  <X className="size-3.5" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {uploadError && <p className="text-xs text-danger">{uploadError}</p>}
        <label htmlFor={inputId} className="sr-only">
          Câu hỏi cho {config.assistantName}
        </label>
        <Textarea
          id={inputId}
          dense
          value={input}
          maxLength={config.maxChars}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKey}
          placeholder="Nhập câu hỏi (Enter để gửi, Shift + Enter xuống dòng)…"
          className="min-h-16"
        />
        <div className="flex items-center gap-2">
          {config.attachments && (
            <>
              <input ref={fileRef} type="file" multiple accept={ACCEPT_DOCS} className="sr-only" tabIndex={-1} onChange={onFiles} aria-hidden />
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                aria-label="Gửi kèm tài liệu (PDF, Word, Excel, PowerPoint)"
                disabled={uploading || chat.running || documents.length >= AGENT_DOCUMENTS_PER_CHAT}
                onClick={() => fileRef.current?.click()}
              >
                {uploading ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Paperclip className="size-4" aria-hidden />}
              </Button>
            </>
          )}
          <span className="flex-1 text-xs text-muted tabular-nums">
            {input.length.toLocaleString("vi-VN")}/{config.maxChars.toLocaleString("vi-VN")}
          </span>
          {chat.running ? (
            <Button type="button" variant="secondary" size="sm" onClick={chat.stop}>
              <Square className="size-3.5" aria-hidden /> Dừng
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={!input.trim() || uploading}>
              <Send className="size-4" aria-hidden /> Gửi
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

function Message({
  message: m,
  name,
  feedback,
  progress,
  onRate,
  mode,
}: {
  message: ChatMessage;
  name: string;
  feedback: boolean;
  progress: string | null;
  onRate: ReturnType<typeof useAssistantChat>["rate"];
  mode: AssistantMode;
}) {
  if (m.role === "user") {
    return <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm whitespace-pre-wrap text-primary-foreground">{m.text}</div>;
  }
  if (m.role === "error") {
    return (
      <div role="alert" className="max-w-[92%] space-y-1 rounded-2xl border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
        <p>{m.text}</p>
        {mode === "public" && (
          <Link href="/lien-he" className="font-semibold text-primary underline underline-offset-4">
            Gửi câu hỏi qua trang Liên hệ
          </Link>
        )}
      </div>
    );
  }
  const links = m.streaming ? [] : internalLinks(m.text);
  const usedTools = [...new Set(m.tools ?? [])];
  return (
    <div className="max-w-[94%] space-y-2 rounded-2xl rounded-bl-md border border-border bg-surface px-3.5 py-2.5">
      <p className="text-xs font-semibold text-muted">{name}</p>
      {m.text ? <SafeMarkdown text={m.text} /> : m.streaming && !progress ? <p className="text-sm text-muted">Đang suy nghĩ…</p> : null}
      {m.streaming && progress && (
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> {progress}
        </p>
      )}
      {(m.actions ?? []).map((a) => (
        <ActionCard key={a.id} initial={a} />
      ))}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="inline-flex items-center gap-1 rounded-full border border-border-strong px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary-soft">
              <ExternalLink className="size-3" aria-hidden /> Mở: {l.label}
            </Link>
          ))}
        </div>
      )}
      {(m.note || m.stopped) && <p className="text-xs text-warning">{m.note ?? "Câu trả lời đã dừng giữa chừng."}</p>}
      {!m.streaming && usedTools.length > 0 && (
        <p className="text-xs text-muted">Đã dùng: {usedTools.map((t) => (AGENT_TOOL_LABELS[t] ?? t).replace(/^Đang /, "").replace(/…$/, "")).join(" · ")}</p>
      )}
      {feedback && !m.streaming && m.runId && <Feedback message={m} onRate={onRate} />}
    </div>
  );
}

function Feedback({ message: m, onRate }: { message: ChatMessage; onRate: ReturnType<typeof useAssistantChat>["rate"] }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rate = async (rating: "UP" | "DOWN", reason?: (typeof AGENT_FEEDBACK_REASONS)[number]) => {
    setError(null);
    try {
      await onRate(m.id, m.runId!, rating, reason);
      setAsking(false);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="sm" iconOnly aria-label="Câu trả lời hữu ích" aria-pressed={m.rating === "UP"} onClick={() => rate("UP")} className={m.rating === "UP" ? "text-success" : "text-muted"}>
          <ThumbsUp className="size-3.5" aria-hidden />
        </Button>
        <Button variant="ghost" size="sm" iconOnly aria-label="Câu trả lời chưa tốt" aria-pressed={m.rating === "DOWN"} onClick={() => setAsking((a) => !a)} className={m.rating === "DOWN" ? "text-danger" : "text-muted"}>
          <ThumbsDown className="size-3.5" aria-hidden />
        </Button>
        {m.rating && <span className="text-xs text-muted">Cảm ơn bạn đã đánh giá.</span>}
      </div>
      {asking && (
        <div className="flex flex-wrap gap-1.5" aria-label="Lý do chưa tốt">
          {AGENT_FEEDBACK_REASONS.map((r) => (
            <Button key={r} variant="secondary" size="sm" onClick={() => rate("DOWN", r)}>
              {AGENT_FEEDBACK_REASON_NAMES[r]}
            </Button>
          ))}
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
