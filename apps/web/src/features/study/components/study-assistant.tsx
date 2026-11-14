"use client";

import { STUDY_HISTORY_TURNS, STUDY_QUESTION_MAX } from "@pvh/shared";
import { BookOpenCheck, RotateCw, Send } from "lucide-react";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, AssistThread, assistHistory, Button, DataState, Textarea, type AssistLine } from "@/shared/ui";
import { askStudy, getStudyStatus } from "../api/study-api";

const EXAMPLES = ["Quang hợp diễn ra ở đâu trong tế bào?", "Gợi ý cách giải bài toán chuyển động thẳng đều", "Tóm tắt ý chính của bài Định luật Niu-tơn"];

// Bước 41 – Trợ lý học tập ("Hỏi bài") của học sinh. Chỉ trả lời từ tài liệu Thư viện số em được đọc, luôn ghi nguồn, gợi ý
// chứ không làm hộ. Cuộc trò chuyện chỉ nằm trong trang này: máy chủ không lưu câu hỏi, tải lại trang là mất.
export function StudyAssistant() {
  const status = useData(getStudyStatus, undefined);
  const [lines, setLines] = useState<AssistLine[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);

  const blocked = status.data?.blocked ?? null;
  const canAsk = !!status.data && !blocked;

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const message = input.trim();
    if (!message || pending || !canAsk) return;
    const history = assistHistory(lines, STUDY_HISTORY_TURNS);
    setInput("");
    setLines((l) => [...l, { role: "user", text: message }]);
    setPending(true);
    try {
      const res = await askStudy(message, history);
      setLines((l) => [...l, { role: "assistant", text: res.reply || "Mình chưa trả lời được câu này, em thử hỏi cách khác nhé." }]);
    } catch (err) {
      setLines((l) => [...l, { role: "error", text: errorText(err) }]);
      // Bị khoá (đang làm trắc nghiệm, tắt) hoặc hết lượt: cập nhật trạng thái để khoá ô hỏi.
      if (err instanceof ApiError && [403, 423, 429].includes(err.status)) status.reload();
    } finally {
      setPending(false);
      status.reload();
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  if (!status.data) return <DataState loading={!status.error} error={status.error} onRetry={status.reload} hasData={false} />;

  return (
    <div className="space-y-4">
      <Alert tone="info" title="Trợ lý chỉ trả lời từ tài liệu Thư viện số của trường mà em được đọc">
        Mỗi ý đều ghi rõ tài liệu và số trang để em mở ra đọc thêm. Trợ lý gợi ý cách làm chứ không làm bài hộ, và tạm khoá khi em đang làm bài
        trắc nghiệm. Câu hỏi không được lưu lại: tải lại trang là cuộc trò chuyện mất.
      </Alert>

      {blocked && (
        <Alert
          tone="warning"
          title={blocked === "quiz" ? "Trợ lý đang tạm khoá" : blocked === "quota" ? "Em đã hỏi hết lượt của hôm nay" : "Trợ lý học tập chưa dùng được"}
          action={
            blocked === "quiz" ? (
              <Button variant="secondary" size="sm" onClick={status.reload}>
                <RotateCw className="size-4" aria-hidden /> Kiểm tra lại
              </Button>
            ) : undefined
          }
        >
          {status.data.message}
        </Alert>
      )}

      <div className="min-h-72 rounded-2xl border border-border bg-surface-muted p-4">
        <AssistThread
          lines={lines}
          pending={pending}
          assistantName="Trợ lý học tập"
          empty={
            <div className="space-y-3">
              <p className="flex items-center gap-2">
                <BookOpenCheck className="size-4 text-primary" aria-hidden /> Em muốn hỏi gì về bài học? Ví dụ:
              </p>
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((ex) => (
                  <Button key={ex} variant="secondary" size="sm" disabled={!canAsk} onClick={() => setInput(ex)}>
                    {ex}
                  </Button>
                ))}
              </div>
            </div>
          }
        />
      </div>

      <form onSubmit={send} className="space-y-2">
        <label htmlFor="study-question" className="sr-only">
          Câu hỏi của em
        </label>
        <Textarea
          id="study-question"
          value={input}
          maxLength={STUDY_QUESTION_MAX}
          disabled={!canAsk}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKey}
          placeholder={canAsk ? "Nhập câu hỏi (Enter để gửi, Shift + Enter để xuống dòng)…" : "Trợ lý đang tạm khoá"}
          className="min-h-20"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted tabular-nums">
            Hôm nay em đã hỏi {status.data.used}/{status.data.limit} câu.
          </p>
          <Button type="submit" loading={pending} disabled={!canAsk || !input.trim()}>
            <Send className="size-4" aria-hidden /> Hỏi
          </Button>
        </div>
      </form>
    </div>
  );
}
