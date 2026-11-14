import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";

// Bước 41 – hiển thị câu trả lời của trợ lý (Hỏi bài, Hỏi nhà trường) dạng markdown ĐÃ LỌC: chỉ đoạn văn, danh sách,
// **đậm**, *nghiêng*, liên kết. Không bao giờ dùng HTML thô (chữ "<script>" hiện đúng như chữ). Chỉ liên kết tới đường dẫn
// trong chính website (bắt đầu bằng một dấu "/") là bấm được; liên kết khác hiện thành chữ thường.
export const isInternalHref = (href: string) => /^\/(?![/\\])\S*$/.test(href);

const INLINE = /(\*\*[^*\n]+\*\*|\[[^\]\n]{1,200}\]\([^\n]{0,500}?\)|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/g;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    const key = `${keyBase}-${m.index}`;
    if (token.startsWith("**")) {
      out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("[")) {
      const close = token.indexOf("](");
      const label = token.slice(1, close);
      const href = token.slice(close + 2, -1);
      out.push(
        isInternalHref(href) ? (
          <Link key={key} href={href} className="font-medium text-primary underline underline-offset-4 hover:text-primary-hover">
            {label}
          </Link>
        ) : (
          label
        ),
      );
    } else {
      out.push(<em key={key}>{token.slice(1, -1)}</em>);
    }
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block = { kind: "p"; lines: string[] } | { kind: "ul" | "ol"; items: string[] };

function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
    const prev = out.at(-1);
    if (!line.trim()) {
      out.push({ kind: "p", lines: [] });
    } else if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      const item = (bullet ?? numbered)![1];
      if (prev && prev.kind === kind) prev.items.push(item);
      else out.push({ kind, items: [item] });
    } else {
      // Tiêu đề markdown (#) hiện như đoạn đậm.
      const heading = /^#{1,6}\s+(.*)$/.exec(line);
      const content = heading ? `**${heading[1]}**` : line;
      if (prev && prev.kind === "p" && prev.lines.length > 0) prev.lines.push(content);
      else out.push({ kind: "p", lines: [content] });
    }
  }
  return out.filter((b) => (b.kind === "p" ? b.lines.length > 0 : b.items.length > 0));
}

export function SafeMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("space-y-2 text-sm leading-relaxed", className)}>
      {blocks(text).map((b, i) => {
        if (b.kind === "p") {
          return (
            <p key={i}>
              {b.lines.map((l, j) => (
                <span key={j}>
                  {j > 0 && <br />}
                  {inline(l, `${i}-${j}`)}
                </span>
              ))}
            </p>
          );
        }
        const List = b.kind;
        return (
          <List key={i} className={cn("space-y-1 pl-5", b.kind === "ul" ? "list-disc" : "list-decimal")}>
            {b.items.map((item, j) => (
              <li key={j}>{inline(item, `${i}-${j}`)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
