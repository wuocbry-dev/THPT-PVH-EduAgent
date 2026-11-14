"use client";

import { QUIZ_RESULT_NOTE, type QuizAvailableDto } from "@pvh/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { listAvailable, startAttempt } from "../api/quizzes-api";
import { Button, EmptyState, ErrorState, Skeleton, useConfirm } from "@/shared/ui";

const scoreText = (s: number | null) => (s === null ? "đang làm" : `${s.toLocaleString("vi-VN")} điểm`);
const SOON_MS = 24 * 60 * 60 * 1000;

// Bước 37: đếm ngược tới giờ đóng khi còn dưới 24 giờ (cập nhật mỗi 30 giây; giờ đóng thật do máy chủ kiểm).
function CloseCountdown({ closesAt }: { closesAt: string }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setLeft(new Date(closesAt).getTime() - Date.now());
    tick();
    const timer = setInterval(tick, 30_000);
    return () => clearInterval(timer);
  }, [closesAt]);
  if (left === null || left <= 0 || left > SOON_MS) return null;
  const hours = Math.floor(left / 3_600_000);
  const minutes = Math.max(1, Math.ceil((left % 3_600_000) / 60_000));
  return (
    <p className="text-sm font-medium text-warning" role="status">
      Còn {hours > 0 ? `${hours} giờ ` : ""}
      {minutes} phút là đóng bài
    </p>
  );
}

function QuizCard({ quiz, onStart, busy }: { quiz: QuizAvailableDto; onStart: (q: QuizAvailableDto) => void; busy: boolean }) {
  const base = usePortalBase();
  const done = quiz.attempts.filter((a) => a.submittedAt);
  const best = done.reduce<number | null>((m, a) => (a.score !== null && (m === null || a.score > m) ? a.score : m), null);
  const out = quiz.attemptsLeft === 0 && !quiz.inProgressId;
  const closed = quiz.closed && !quiz.inProgressId;
  return (
    <li className="space-y-2 rounded-2xl bg-surface border border-border p-3">
      <p className="font-semibold">{quiz.title}</p>
      <p className="text-sm opacity-75">
        {quiz.subjectName} · {quiz.questionCount} câu
        {quiz.durationMinutes ? ` · ${quiz.durationMinutes} phút` : " · không giới hạn thời gian"}
        {quiz.maxAttempts ? ` · còn ${quiz.attemptsLeft}/${quiz.maxAttempts} lần` : ""}
      </p>
      {(quiz.opensAt || quiz.closesAt) && (
        <p className="text-sm">
          {quiz.opensAt ? `Mở từ ${formatDateTime(quiz.opensAt)}` : "Đang mở"}
          {quiz.closesAt ? ` đến ${formatDateTime(quiz.closesAt)}` : ""}
        </p>
      )}
      {quiz.closesAt && !quiz.closed && <CloseCountdown closesAt={quiz.closesAt} />}
      {quiz.description && <p className="text-sm text-muted">{quiz.description}</p>}
      {best !== null && <p className="text-sm">Cao nhất: {best.toLocaleString("vi-VN")} điểm</p>}
      <Button
        
        disabled={busy || out || closed}
        onClick={() => onStart(quiz)}
        full className="sm:w-auto"
      >
        {quiz.inProgressId ? "Làm tiếp" : closed ? "Đã đóng bài" : out ? "Đã hết lượt làm" : done.length ? "Làm lại" : "Bắt đầu làm bài"}
      </Button>
      {done.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">Các lần đã làm ({done.length})</summary>
          <ul className="mt-1 space-y-1">
            {done.map((a) => (
              <li key={a.id}>
                <Link href={`${base}/trac-nghiem/${a.id}`} className="underline">
                  {formatDateTime(a.submittedAt!)}
                </Link>{" "}
                – {scoreText(a.score)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function useStartQuiz() {
  const ask = useConfirm();
  const router = useRouter();
  const base = usePortalBase();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function start(quiz: QuizAvailableDto) {
    if (!quiz.inProgressId && quiz.durationMinutes && !(await ask(`Bài có ${quiz.durationMinutes} phút. Đồng hồ chạy ngay khi bắt đầu. Bắt đầu?`))) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await startAttempt(quiz.id);
      router.push(`${base}/trac-nghiem/${attempt.id}`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return { start, busy, error };
}

// Danh sách bài ôn tập em được làm (đúng khối/lớp), kèm lịch sử các lần làm.
export function QuizList() {
  const { data, error, reload } = useData(listAvailable, undefined);
  const { start, busy, error: startError } = useStartQuiz();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Skeleton />;
  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning">
        {QUIZ_RESULT_NOTE}
      </p>
      {startError && <p className="text-sm text-danger">{startError}</p>}
      {data.length === 0 ? (
        <EmptyState title="Hiện chưa có bài ôn tập nào cho lớp em.">Khi thầy cô giao bài ôn tập, bài sẽ hiện ở đây.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {data.map((q) => (
            <QuizCard key={q.id} quiz={q} onStart={start} busy={busy} />
          ))}
        </ul>
      )}
    </div>
  );
}

// Trong trang tài liệu thư viện: bài ôn tập gắn với tài liệu (chỉ hiện với học sinh; người khác API trả lỗi thì ẩn).
export function LibraryQuizzes({ libraryItemId }: { libraryItemId: string }) {
  const { data } = useData(listAvailable, libraryItemId);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!data || data.length === 0) return null;
  async function start(quiz: QuizAvailableDto) {
    setBusy(true);
    try {
      const attempt = await startAttempt(quiz.id);
      router.push(`/hoc-sinh/trac-nghiem/${attempt.id}`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Ôn tập với tài liệu này</h2>
      <p className="text-xs text-muted">{QUIZ_RESULT_NOTE}</p>
      {error && <p className="text-sm text-danger">{error}</p>}
      <ul className="space-y-2">
        {data.map((q) => (
          <li key={q.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 flex-1">
              {q.title} ({q.questionCount} câu{q.durationMinutes ? `, ${q.durationMinutes} phút` : ""})
            </span>
            <Button disabled={busy || ((q.attemptsLeft === 0 || q.closed) && !q.inProgressId)} onClick={() => start(q)} size="sm">
              {q.inProgressId ? "Làm tiếp" : q.closed ? "Đã đóng" : "Làm bài"}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
