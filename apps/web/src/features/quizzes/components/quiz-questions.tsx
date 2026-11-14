"use client";

import {
  QUIZ_MAX_OPTIONS,
  QUIZ_MIN_OPTIONS,
  QUIZ_OPTION_LETTERS,
  type QuizDraftResultDto,
  type QuizEditDto,
  type QuizImportPreviewDto,
  type QuizQuestionInput,
} from "@pvh/shared";
import { useState } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { errorText } from "@/shared/lib/use-data";
import { confirmImport, downloadTemplate, previewImport, saveQuestions, uploadQuestionImage } from "../api/quizzes-api";
import { AiDraftPanel } from "./quiz-ai-draft";
import { Badge, Button, buttonStyles, errorClass, FileInput, FormActions, Input, Table, Textarea, useToast } from "@/shared/ui";

const small = buttonStyles({ variant: "secondary", size: "sm" });

interface Draft {
  key: number;
  text: string;
  images: string[];
  explanation: string;
  options: { content: string; correct: boolean }[];
  // Bước 41: câu do AI soạn nháp (chưa lưu) – nhãn nhắc thầy cô kiểm tra lại.
  ai?: string;
}

let seq = 0;
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Nội dung câu hỏi soạn dạng văn bản (đoạn cách nhau bằng dòng trống) + ảnh; server làm sạch lại HTML.
function toHtml(d: Draft): string {
  const text = d.text
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${escape(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return text + d.images.map((src) => `<img src="${escape(src)}" alt="">`).join("");
}

function fromHtml(html: string): Pick<Draft, "text" | "images"> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const images = [...doc.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "").filter(Boolean);
  doc.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  const blocks = [...doc.body.querySelectorAll("p")].map((p) => p.textContent ?? "");
  return { text: (blocks.length ? blocks : [doc.body.textContent ?? ""]).join("\n\n").trim(), images };
}

const toDraft = (q: QuizEditDto["questions"][number]): Draft => ({
  key: ++seq,
  ...fromHtml(q.content),
  explanation: q.explanation ?? "",
  options: q.options.map((o) => ({ content: o.content, correct: o.correct })),
});
const empty = (): Draft => ({ key: ++seq, text: "", images: [], explanation: "", options: [{ content: "", correct: true }, { content: "", correct: false }, { content: "", correct: false }, { content: "", correct: false }] });

// Soạn câu hỏi: thêm/xoá/đổi thứ tự câu, đánh dấu một hoặc nhiều đáp án đúng, chèn ảnh, xem trước như học sinh thấy.
// Khoá khi đã có học sinh làm bài.
export function QuizQuestions({ quiz, onSaved }: { quiz: QuizEditDto; onSaved: (q: QuizEditDto) => void }) {
  const [drafts, setDrafts] = useState<Draft[]>(() => (quiz.questions.length ? quiz.questions.map(toDraft) : [empty()]));
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const locked = quiz.attemptCount > 0;

  // Nháp của AI chèn vào cuối (thay câu trống mặc định nếu chưa soạn gì); chỉ lưu khi thầy cô bấm Lưu.
  function addAiDrafts(result: QuizDraftResultDto) {
    const added: Draft[] = result.questions.map((q) => ({
      key: ++seq,
      ...fromHtml(q.content),
      explanation: q.explanation ?? "",
      options: q.options,
      ai: q.sourcePage ? `Nháp AI – trang ${q.sourcePage}` : "Nháp AI",
    }));
    setDrafts((all) => [...all.filter((d) => d.text.trim() || d.images.length || d.options.some((o) => o.content.trim())), ...added]);
    setPreview(false);
    const dropped = result.dropped > 0 ? ` Bỏ ${result.dropped} câu AI trả về sai cấu trúc.` : "";
    if (added.length > 0) toast.success(`AI đã soạn ${added.length} câu nháp ở cuối danh sách.${dropped} Hãy kiểm tra, sửa rồi bấm Lưu.`);
    else setError(`AI chưa soạn được câu hợp lệ nào.${dropped} Thử khoảng trang khác hoặc đoạn văn dài hơn.`);
  }

  const update = (key: number, change: (d: Draft) => Draft) => setDrafts((all) => all.map((d) => (d.key === key ? change(d) : d)));
  const move = (i: number, by: number) =>
    setDrafts((all) => {
      const next = [...all];
      const [d] = next.splice(i, 1);
      next.splice(i + by, 0, d);
      return next;
    });

  async function save() {
    const questions: QuizQuestionInput[] = drafts.map((d) => ({
      content: toHtml(d),
      explanation: d.explanation.trim() || null,
      options: d.options.map((o) => ({ content: o.content.trim(), correct: o.correct })),
    }));
    const bad = questions.findIndex((q) => !q.content || q.options.some((o) => !o.content) || !q.options.some((o) => o.correct));
    if (bad >= 0) return setError(`Câu ${bad + 1}: cần nội dung, đủ đáp án và ít nhất một đáp án đúng`);
    setBusy(true);
    setError(null);
    try {
      const saved = await saveQuestions(quiz.id, questions);
      toast.success(`Đã lưu ${saved.questions.length} câu hỏi.`);
      onSaved(saved);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function addImage(key: number, file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const media = await uploadQuestionImage(file);
      update(key, (d) => ({ ...d, images: [...d.images, mediaSrc(media.url)] }));
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (locked) {
    return (
      <div className="space-y-3">
        <p className="rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning">
          Đã có {quiz.attemptCount} lượt làm bài nên câu hỏi không sửa được nữa (để kết quả và thống kê không bị sai). Muốn đổi câu hỏi, hãy
          ẩn bộ này và soạn bộ mới.
        </p>
        <QuestionPreview drafts={quiz.questions.map(toDraft)} showCorrect />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => setPreview((p) => !p)}>
          {preview ? "← Quay lại soạn" : "Xem trước như học sinh"}
        </Button>
        <ImportPanel quizId={quiz.id} onDone={(q) => { setDrafts(q.questions.map(toDraft)); toast.success(`Đã nhập, bộ câu hỏi có ${q.questions.length} câu.`); onSaved(q); }} />
        <AiDraftPanel quiz={quiz} onDrafts={addAiDrafts} />
      </div>
      {preview ? (
        <QuestionPreview drafts={drafts} />
      ) : (
        <ol className="space-y-4">
          {drafts.map((d, i) => (
            <li key={d.key} className="space-y-2 rounded-2xl bg-surface border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">Câu {i + 1}</span>
                {d.ai && <Badge tone="warning">{d.ai}</Badge>}
                <span className="ml-auto flex gap-1">
                  <Button variant="secondary" size="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Lên">↑</Button>
                  <Button variant="secondary" size="sm" disabled={i === drafts.length - 1} onClick={() => move(i, 1)} aria-label="Xuống">↓</Button>
                  <Button variant="secondary" size="sm" onClick={() => setDrafts((all) => all.filter((x) => x.key !== d.key))}>
                    Xoá câu
                  </Button>
                </span>
              </div>
              <Textarea
                value={d.text}
                onChange={(e) => update(d.key, (x) => ({ ...x, text: e.target.value }))}
                rows={3}
                placeholder="Nội dung câu hỏi"
                aria-label={`Nội dung câu ${i + 1}`}
                
              />
              <div className="flex flex-wrap items-center gap-2">
                {d.images.map((src) => (
                  <span key={src} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" className="h-16 rounded-xl border border-border" />
                    <button
                      type="button"
                      aria-label="Bỏ ảnh"
                      className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-danger text-sm text-danger-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                      onClick={() => update(d.key, (x) => ({ ...x, images: x.images.filter((s) => s !== src) }))}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <label className={`${small} cursor-pointer`}>
                  + Ảnh
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" onChange={(e) => addImage(d.key, e.target.files?.[0])} />
                </label>
              </div>
              <fieldset className="space-y-1">
                <legend className="text-sm text-muted">Đáp án (đánh dấu ô bên trái cho đáp án đúng; nhiều đáp án đúng thì phải chọn đúng hết mới được điểm)</legend>
                {d.options.map((o, j) => (
                  <div key={j} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={o.correct}
                      aria-label={`Đáp án ${QUIZ_OPTION_LETTERS[j]} đúng`}
                      onChange={() => update(d.key, (x) => ({ ...x, options: x.options.map((y, k) => (k === j ? { ...y, correct: !y.correct } : y)) }))}
                    />
                    <b className="w-4">{QUIZ_OPTION_LETTERS[j]}</b>
                    <Input
                      value={o.content}
                      maxLength={1000}
                      onChange={(e) => update(d.key, (x) => ({ ...x, options: x.options.map((y, k) => (k === j ? { ...y, content: e.target.value } : y)) }))}
                      
                      aria-label={`Đáp án ${QUIZ_OPTION_LETTERS[j]}`}
                    />
                    {d.options.length > QUIZ_MIN_OPTIONS && (
                      <Button aria-label="Bỏ đáp án" variant="secondary" size="sm" onClick={() => update(d.key, (x) => ({ ...x, options: x.options.filter((_, k) => k !== j) }))}>
                        −
                      </Button>
                    )}
                  </div>
                ))}
                {d.options.length < QUIZ_MAX_OPTIONS && (
                  <Button variant="secondary" size="sm" onClick={() => update(d.key, (x) => ({ ...x, options: [...x.options, { content: "", correct: false }] }))}>
                    + Đáp án
                  </Button>
                )}
              </fieldset>
              <Input
                value={d.explanation}
                onChange={(e) => update(d.key, (x) => ({ ...x, explanation: e.target.value }))}
                placeholder="Giải thích (hiện sau khi nộp, nếu cho xem đáp án)"
                
              />
            </li>
          ))}
        </ol>
      )}
      {error && <p className={errorClass}>{error}</p>}
      <FormActions>
        <Button variant="secondary" size="sm" onClick={() => setDrafts((all) => [...all, empty()])}>
          + Thêm câu
        </Button>
        <button type="button" onClick={save} disabled={busy} className={buttonStyles()}>
          {busy ? "Đang lưu…" : `Lưu ${drafts.length} câu hỏi`}
        </button>
      </FormActions>
    </div>
  );
}

// Xem trước như học sinh thấy (không lộ đáp án), hoặc kèm đáp án đúng khi chỉ xem.
function QuestionPreview({ drafts, showCorrect = false }: { drafts: Draft[]; showCorrect?: boolean }) {
  return (
    <ol className="space-y-4">
      {drafts.map((d, i) => (
        <li key={d.key} className="space-y-2">
          <div className="flex gap-2">
            <span className="font-semibold">Câu {i + 1}.</span>
            <div className="rich-content min-w-0 flex-1" dangerouslySetInnerHTML={{ __html: toHtml(d) }} />
          </div>
          {d.options.filter((o) => o.correct).length > 1 && <p className="text-xs text-muted">Chọn tất cả đáp án đúng.</p>}
          <ul className="space-y-1">
            {d.options.map((o, j) => (
              <li key={j} className={`rounded-xl border px-3 py-2 text-sm ${showCorrect && o.correct ? "border-success bg-success-soft " : "border-border"}`}>
                <b>{QUIZ_OPTION_LETTERS[j]}.</b> {o.content}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

// Nhập câu hỏi từ Excel theo file mẫu: xem trước từng dòng (lỗi kèm lý do) → xác nhận thêm câu hợp lệ vào cuối bộ.
function ImportPanel({ quizId, onDone }: { quizId: string; onDone: (q: QuizEditDto) => void }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<QuizImportPreviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await previewImport(quizId, file));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  async function confirmIt() {
    if (!result) return;
    setBusy(true);
    try {
      onDone(await confirmImport(result.previewId));
      setResult(null);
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
        Nhập từ Excel
      </Button>
    );
  }
  return (
    <div className="w-full space-y-2 rounded-2xl bg-surface border border-border p-3">
      <p className="text-sm">
        Cột: Câu hỏi, A, B, C, D (E, F tuỳ chọn), Đáp án đúng (vd. <code>B</code> hoặc <code>A, C</code>), Giải thích.{" "}
        <Button variant="ghost" onClick={() => downloadTemplate().catch((e) => setError(errorText(e)))}>
          Tải file mẫu
        </Button>
        . Lưu ý: nhập Excel sẽ thêm câu vào cuối bộ, hãy lưu phần đang soạn trước.
      </p>
      <FileInput
        label="File câu hỏi (.xlsx)"
        buttonLabel="Chọn file Excel"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        disabled={busy}
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      {error && <p className={errorClass}>{error}</p>}
      {result && (
        <div className="space-y-2">
          <p className="text-sm">
            {result.okCount} câu hợp lệ, {result.errorCount} dòng lỗi (sẽ bỏ qua).
          </p>
          <Table maxHeight="16rem">
            <thead>
              <tr>
                <th className="p-1">Dòng</th>
                <th className="p-1">Câu hỏi</th>
                <th className="p-1">Đúng</th>
                <th className="p-1">Kết quả</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((r) => (
                <tr key={r.row} className={r.status === "ERROR" ? "bg-danger-soft" : ""}>
                  <td className="p-1">{r.row}</td>
                  <td className="max-w-48 truncate p-1">{r.question}</td>
                  <td className="p-1">{r.correct}</td>
                  <td className="p-1">{r.message ?? "Hợp lệ"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Button disabled={busy || result.okCount === 0} onClick={confirmIt} >
            Thêm {result.okCount} câu
          </Button>
        </div>
      )}
      <Button variant="secondary" size="sm" onClick={() => { setOpen(false); setResult(null); }}>
        Đóng
      </Button>
    </div>
  );
}
