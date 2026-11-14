"use client";

import {
  QUIZ_DRAFT_LEVEL_NAMES,
  QUIZ_DRAFT_LEVELS,
  QUIZ_DRAFT_MAX_PAGES,
  QUIZ_DRAFT_MAX_QUESTIONS,
  QUIZ_DRAFT_TEXT_MAX,
  QUIZ_DRAFT_TYPE_NAMES,
  QUIZ_DRAFT_TYPES,
  QUIZ_DRAFTS_PER_HOUR,
  type QuizDraftLevel,
  type QuizDraftResultDto,
  type QuizDraftType,
  type QuizEditDto,
} from "@pvh/shared";
import { Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Button, Field, Input, Select, Textarea } from "@/shared/ui";
import { draftWithAi, getFormOptions } from "../api/quizzes-api";

// Bước 41 – nhờ AI soạn NHÁP câu hỏi từ một khoảng trang của tài liệu thư viện (đã lập chỉ mục) hoặc đoạn văn dán vào.
// Kết quả chỉ được chèn vào danh sách đang soạn (chưa lưu, có nhãn "Nháp AI"); thầy cô sửa/xoá từng câu rồi tự bấm Lưu.
export function AiDraftPanel({ quiz, onDrafts }: { quiz: QuizEditDto; onDrafts: (result: QuizDraftResultDto) => void }) {
  const [open, setOpen] = useState(false);
  const options = useData(getFormOptions, undefined);
  const readable = (options.data?.libraryItems ?? []).filter((i) => i.aiPages);
  const [source, setSource] = useState<"library" | "text">("library");
  const [itemId, setItemId] = useState("");
  const [pageFrom, setPageFrom] = useState("1");
  const [pageTo, setPageTo] = useState("3");
  const [text, setText] = useState("");
  const [count, setCount] = useState("5");
  const [level, setLevel] = useState<QuizDraftLevel>("UNDERSTAND");
  const [type, setType] = useState<QuizDraftType>("SINGLE");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = itemId || (readable.some((i) => i.id === quiz.libraryItemId) ? quiz.libraryItemId! : (readable[0]?.id ?? ""));
  const pages = readable.find((i) => i.id === chosen)?.aiPages ?? null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const common = { count: Number(count), level, type };
      const result = await draftWithAi(
        quiz.id,
        source === "library" ? { ...common, libraryItemId: chosen, pageFrom: Number(pageFrom), pageTo: Number(pageTo) } : { ...common, text },
      );
      onDrafts(result);
      setOpen(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Sparkles className="size-4" aria-hidden /> Tạo nháp bằng AI
      </Button>
    );
  }

  return (
    <form onSubmit={submit} className="w-full space-y-3 rounded-2xl border border-border bg-surface p-4">
      <Alert tone="info" title="AI chỉ soạn nháp">
        Câu hỏi được chèn vào cuối danh sách đang soạn (chưa lưu). Thầy cô kiểm tra, sửa hoặc xoá từng câu rồi bấm Lưu. Mỗi giờ tạo nháp tối đa{" "}
        {QUIZ_DRAFTS_PER_HOUR} lần.
      </Alert>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Nguồn soạn câu hỏi">
        <Button size="sm" variant={source === "library" ? "primary" : "secondary"} aria-pressed={source === "library"} onClick={() => setSource("library")}>
          Từ tài liệu thư viện
        </Button>
        <Button size="sm" variant={source === "text" ? "primary" : "secondary"} aria-pressed={source === "text"} onClick={() => setSource("text")}>
          Dán đoạn văn
        </Button>
      </div>

      {source === "library" ? (
        readable.length === 0 ? (
          <p className="text-sm text-muted">
            {options.data ? "Chưa có tài liệu PDF nào trợ lý đọc được (bản scan không dùng được). Hãy dán đoạn văn." : "Đang tải danh sách tài liệu…"}
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
            <Field label="Tài liệu">
              {(p) => (
                <Select {...p} value={chosen} onChange={(e) => setItemId(e.target.value)}>
                  {readable.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title} ({i.aiPages} trang)
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Từ trang">{(p) => <Input {...p} type="number" min={1} max={pages ?? undefined} value={pageFrom} onChange={(e) => setPageFrom(e.target.value)} />}</Field>
            <Field label="Đến trang" hint={`Tối đa ${QUIZ_DRAFT_MAX_PAGES} trang mỗi lần`}>
              {(p) => <Input {...p} type="number" min={1} max={pages ?? undefined} value={pageTo} onChange={(e) => setPageTo(e.target.value)} />}
            </Field>
          </div>
        )
      ) : (
        <Field label="Đoạn văn" hint={`Từ 50 đến ${QUIZ_DRAFT_TEXT_MAX.toLocaleString("vi-VN")} ký tự; AI chỉ soạn từ nội dung này.`}>
          {(p) => <Textarea {...p} value={text} maxLength={QUIZ_DRAFT_TEXT_MAX} onChange={(e) => setText(e.target.value)} className="min-h-40" />}
        </Field>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Số câu">{(p) => <Input {...p} type="number" min={1} max={QUIZ_DRAFT_MAX_QUESTIONS} value={count} onChange={(e) => setCount(e.target.value)} />}</Field>
        <Field label="Mức độ">
          {(p) => (
            <Select {...p} value={level} onChange={(e) => setLevel(e.target.value as QuizDraftLevel)}>
              {QUIZ_DRAFT_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {QUIZ_DRAFT_LEVEL_NAMES[l]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Loại câu">
          {(p) => (
            <Select {...p} value={type} onChange={(e) => setType(e.target.value as QuizDraftType)}>
              {QUIZ_DRAFT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {QUIZ_DRAFT_TYPE_NAMES[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy} disabled={source === "library" ? !chosen : text.trim().length < 50}>
          {busy ? "AI đang soạn…" : "Tạo nháp"}
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
          Đóng
        </Button>
      </div>
    </form>
  );
}
