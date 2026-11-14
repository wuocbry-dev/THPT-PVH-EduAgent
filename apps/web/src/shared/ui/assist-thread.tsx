import type { ReactNode } from "react";
import { cn } from "./cn";
import { SafeMarkdown } from "./safe-markdown";

export type AssistLine = { role: "user" | "assistant"; text: string } | { role: "error"; text: string; extra?: ReactNode };

// Bước 41 – khung hội thoại của "Hỏi bài" và "Hỏi nhà trường". Câu trả lời qua SafeMarkdown (không HTML thô); lịch sử chỉ
// nằm trong trang (máy chủ không lưu). `aria-live` để trình đọc màn hình đọc câu trả lời mới.
export function AssistThread({
  lines,
  pending,
  empty,
  assistantName,
  className,
}: {
  lines: AssistLine[];
  pending: boolean;
  empty: ReactNode;
  assistantName: string;
  className?: string;
}) {
  return (
    <div className={cn("space-y-3", className)} aria-live="polite">
      {lines.length === 0 && !pending && <div className="text-sm text-muted">{empty}</div>}
      {lines.map((line, i) =>
        line.role === "error" ? (
          <div key={i} role="alert" className="max-w-[92%] space-y-2 rounded-2xl border border-danger/35 bg-danger-soft px-4 py-3 text-sm text-danger">
            <p>{line.text}</p>
            {line.extra}
          </div>
        ) : line.role === "user" ? (
          <div key={i} className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm whitespace-pre-wrap text-primary-foreground">
            {line.text}
          </div>
        ) : (
          <div key={i} className="max-w-[92%] rounded-2xl rounded-bl-md border border-border bg-surface px-4 py-3">
            <p className="mb-1 text-xs font-semibold text-muted">{assistantName}</p>
            <SafeMarkdown text={line.text} />
          </div>
        ),
      )}
      {pending && <p className="text-sm text-muted">{assistantName} đang trả lời…</p>}
    </div>
  );
}

// Lịch sử gửi lại cho máy chủ: chỉ các lượt hỏi/đáp thành công, N lượt cuối (máy chủ vẫn lọc lại, coi là dữ liệu không tin cậy).
export function assistHistory(lines: AssistLine[], max: number): { role: "user" | "assistant"; text: string }[] {
  return lines
    .filter((l): l is Extract<AssistLine, { role: "user" | "assistant" }> => l.role === "user" || l.role === "assistant")
    .slice(-max)
    .map((l) => ({ role: l.role, text: l.text.slice(0, 1000) }));
}
