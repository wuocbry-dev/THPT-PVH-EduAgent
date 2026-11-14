"use client";

import { PUBLIC_HISTORY_TURNS, PUBLIC_QUESTION_MAX, type AssistReplyDto } from "@pvh/shared";
import { MessageCircleQuestion, Send, X } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { api, ApiError } from "@/shared/lib/api-client";
import { errorText } from "@/shared/lib/use-data";
import { AssistThread, assistHistory, Button, Textarea, type AssistLine } from "@/shared/ui";

const askSchool = (message: string, history: AssistLine[]) =>
  api<AssistReplyDto>("/public/ask", { method: "POST", body: JSON.stringify({ message, history: assistHistory(history, PUBLIC_HISTORY_TURNS) }) });

const contactLink = (
  <Link href="/lien-he" className="font-semibold text-primary underline underline-offset-4">
    Gửi câu hỏi qua trang Liên hệ
  </Link>
);

// Bước 41 – ô "Hỏi nhà trường" trên website công khai: trả lời về tuyển sinh, sự kiện, tin đã đăng, liên hệ, chỉ từ dữ liệu
// công khai. Không đăng nhập; lịch sử chỉ nằm trong trang (máy chủ không lưu). Tạm ngưng/quá giới hạn → chỉ đường Liên hệ.
export function PublicAsk() {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<AssistLine[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const panelId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const message = input.trim();
    if (!message || pending) return;
    const before = lines;
    setInput("");
    setLines((l) => [...l, { role: "user", text: message }]);
    setPending(true);
    try {
      const res = await askSchool(message, before);
      setLines((l) => [...l, { role: "assistant", text: res.reply || "Xin lỗi, chưa trả lời được câu này." }]);
    } catch (err) {
      const blocked = err instanceof ApiError && (err.status === 423 || err.status === 429);
      setLines((l) => [...l, { role: "error", text: blocked ? errorText(err) : "Chưa trả lời được lúc này, bạn thử lại sau ít phút.", extra: contactLink }]);
    } finally {
      setPending(false);
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <div className="fixed right-4 bottom-4 z-40 flex flex-col items-end gap-3 print:hidden">
      {open && (
        <section
          id={panelId}
          aria-label="Hỏi nhà trường"
          className="flex max-h-[min(36rem,calc(100dvh-6rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card)"
        >
          <header className="flex items-center justify-between gap-2 border-b border-border bg-navy px-4 py-3 text-navy-foreground">
            <div>
              <h2 className="text-sm font-semibold">Hỏi nhà trường</h2>
              <p className="text-xs opacity-85">Tuyển sinh, sự kiện, tin tức, liên hệ</p>
            </div>
            <Button variant="ghost" size="sm" iconOnly aria-label="Đóng ô hỏi đáp" className="text-navy-foreground hover:bg-navy-foreground/10" onClick={() => setOpen(false)}>
              <X className="size-4" aria-hidden />
            </Button>
          </header>
          <div className="min-h-40 flex-1 overflow-y-auto bg-surface-muted p-3">
            <AssistThread
              lines={lines}
              pending={pending}
              assistantName="Trợ lý của trường"
              empty={
                <p>
                  Bạn có thể hỏi: “Điểm chuẩn lớp 10 năm nay?”, “Khi nào khai giảng?”, “Số điện thoại văn phòng trường?”. Câu hỏi về điểm, tài khoản
                  hay thông tin học sinh vui lòng liên hệ trực tiếp nhà trường.
                </p>
              }
            />
          </div>
          <form onSubmit={send} className="space-y-2 border-t border-border p-3">
            <label htmlFor={`${panelId}-q`} className="sr-only">
              Câu hỏi của bạn
            </label>
            <Textarea
              id={`${panelId}-q`}
              ref={inputRef}
              dense
              value={input}
              maxLength={PUBLIC_QUESTION_MAX}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
              placeholder="Nhập câu hỏi…"
              className="min-h-16"
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted">Câu trả lời do AI soạn từ dữ liệu trên website, có thể chưa đầy đủ.</p>
              <Button type="submit" size="sm" loading={pending} disabled={!input.trim()}>
                <Send className="size-4" aria-hidden /> Gửi
              </Button>
            </div>
          </form>
        </section>
      )}
      <Button
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="rounded-full shadow-(--shadow-card)"
        onClick={() => {
          setOpen((o) => !o);
          setTimeout(() => inputRef.current?.focus(), 0);
        }}
      >
        <MessageCircleQuestion className="size-5" aria-hidden /> Hỏi nhà trường
      </Button>
    </div>
  );
}
