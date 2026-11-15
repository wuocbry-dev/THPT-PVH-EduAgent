"use client";

import { createSseParser, type AgentActionDto, type AgentFeedbackRating, type AgentFeedbackReason, type AssistantMode, type AssistantPageRef } from "@pvh/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, apiStream } from "@/shared/lib/api-client";
import { loadChat, saveChat } from "@/shared/lib/chat-storage";
import { MODES } from "./config";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  at: number;
  runId?: string | null;
  streaming?: boolean;
  stopped?: boolean;
  // Thông báo nhỏ dưới câu trả lời (vd. "Đã dừng vì bạn vừa hỏi ở cửa sổ khác.").
  note?: string;
  // Tên tool đã dùng trong lượt (chỉ tên, để hiện "đã dùng").
  tools?: string[];
  actions?: AgentActionDto[];
  rating?: AgentFeedbackRating;
  // Lỗi do bị chặn (423/429): khung hiện kèm đường liên hệ ở chế độ khách.
  blocked?: boolean;
}

let seq = 0;
const newId = () => `m${Date.now().toString(36)}${(++seq).toString(36)}`;

// Bước 42 – một cuộc trò chuyện theo luồng (SSE) cho cả ba chế độ. Lịch sử chỉ ở sessionStorage của tab (khoá theo người
// dùng + chế độ); gửi lên máy chủ vài lượt cuối như dữ liệu không tin cậy. Dừng = huỷ fetch (máy chủ huỷ lượt).
export function useAssistantChat({ mode, userId, devUserEmail }: { mode: AssistantMode; userId: string | null; devUserEmail?: string }) {
  const config = MODES[mode];
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadedKey = useRef<string | null>(null);
  const storageKey = `${userId ?? "guest"}:${mode}`;

  // Đọc lịch sử sau khi gắn vào trang (sessionStorage không có khi dựng ở máy chủ); đổi tài khoản/chế độ thì đọc khoá khác.
  useEffect(() => {
    const restore = () => {
      setMessages(loadChat(userId, mode).map((t) => ({ id: newId(), role: t.role, text: t.text, at: t.at, runId: t.runId ?? null })));
      loadedKey.current = storageKey;
    };
    restore();
  }, [userId, mode, storageKey]);

  useEffect(() => {
    if (loadedKey.current !== storageKey) return;
    saveChat(
      userId,
      mode,
      messages
        .filter((m) => m.role !== "error" && !m.streaming && m.text.trim())
        .map((m) => ({ role: m.role as "user" | "assistant", text: m.text, at: m.at, runId: m.runId ?? null })),
    );
  }, [messages, userId, mode, storageKey]);

  // Rời hẳn khung (đóng trang) thì huỷ lượt đang chạy.
  useEffect(() => () => abortRef.current?.abort(), []);

  const patch = (id: string, change: (m: ChatMessage) => ChatMessage) => setMessages((all) => all.map((m) => (m.id === id ? change(m) : m)));

  const send = useCallback(
    async (text: string, extra: { page?: AssistantPageRef | null; documentIds?: string[] } = {}) => {
      const message = text.trim();
      if (!message || running) return;
      const history = messages
        .filter((m) => (m.role === "user" || m.role === "assistant") && !m.streaming && m.text.trim())
        .slice(-config.historyTurns)
        .map((m) => ({ role: m.role, text: m.text.slice(0, 1000) }));
      const replyId = newId();
      const now = Date.now();
      setMessages((all) => [
        ...all,
        { id: newId(), role: "user", text: message, at: now },
        { id: replyId, role: "assistant", text: "", at: now, streaming: true, tools: [], actions: [] },
      ]);
      setRunning(true);
      setProgress(null);
      const abort = new AbortController();
      abortRef.current = abort;
      let finished = false;
      try {
        const res = await apiStream(config.streamPath, {
          method: "POST",
          signal: abort.signal,
          headers: devUserEmail ? { "x-dev-user-email": devUserEmail } : undefined,
          body: JSON.stringify({
            message,
            history,
            ...(extra.page ? { page: extra.page.id ? { kind: extra.page.kind, id: extra.page.id } : { kind: extra.page.kind } } : {}),
            ...(extra.documentIds?.length ? { documentIds: extra.documentIds } : {}),
          }),
        });
        const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
        const parse = createSseParser();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const event of parse(value)) {
            if (event.type === "delta") {
              setProgress(null);
              patch(replyId, (m) => ({ ...m, text: m.text + event.text }));
            } else if (event.type === "tool") {
              setProgress(event.label);
              patch(replyId, (m) => ({ ...m, tools: [...(m.tools ?? []), event.name] }));
            } else if (event.type === "action" || event.type === "plan") {
              patch(replyId, (m) => ({ ...m, actions: [...(m.actions ?? []), event.action] }));
            } else if (event.type === "done") {
              finished = true;
              patch(replyId, (m) => ({ ...m, text: event.reply || m.text, runId: event.runId, streaming: false, stopped: event.stopped || m.stopped }));
            } else if (event.type === "error") {
              if (event.code) patch(replyId, (m) => ({ ...m, stopped: true, note: event.message }));
              else {
                finished = true;
                setMessages((all) => all.map((m) => (m.id === replyId ? { id: replyId, role: "error", text: event.message, at: m.at } : m)));
              }
            }
          }
        }
      } catch (err) {
        if (abort.signal.aborted) {
          patch(replyId, (m) => ({ ...m, streaming: false, stopped: true, note: m.note ?? "Bạn đã dừng câu trả lời." }));
        } else {
          finished = true;
          const blocked = err instanceof ApiError && (err.status === 423 || err.status === 429);
          const text = err instanceof Error ? err.message : String(err);
          setMessages((all) => all.map((m) => (m.id === replyId ? { id: replyId, role: "error", text, at: m.at, blocked } : m)));
        }
      } finally {
        if (!finished) patch(replyId, (m) => (m.role === "assistant" ? { ...m, streaming: false, stopped: m.stopped || !m.text } : m));
        setMessages((all) => all.filter((m) => !(m.id === replyId && m.role === "assistant" && !m.text && !m.actions?.length && !m.note)));
        if (abortRef.current === abort) abortRef.current = null;
        setRunning(false);
        setProgress(null);
      }
    },
    [config.historyTurns, config.streamPath, devUserEmail, messages, running],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
  }, []);

  const rate = useCallback(async (id: string, runId: string, rating: AgentFeedbackRating, reason?: AgentFeedbackReason) => {
    await api("/agent/feedback", { method: "POST", body: JSON.stringify({ runId, rating, ...(reason ? { reason } : {}) }) });
    patch(id, (m) => ({ ...m, rating }));
  }, []);

  return { messages, running, progress, send, stop, reset, rate };
}
