"use client";

import {
  SETTABLE_TASK_STATUSES,
  TASK_STATUS_NAMES,
  TASK_SUBMISSION_MAX_FILES,
  TASK_SUBMISSION_MIME_TYPES,
  type SettableTaskStatus,
  type TaskAssigneeDto,
  type TaskAssigneeGroupsDto,
  type TaskAssigneeRowDto,
  type TaskAssigneeSelection,
  type TaskCommentDto,
  type TaskDto,
} from "@pvh/shared";
import { useMemo, useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { downloadSigned, formatBytes, uploadPrivateFile } from "@/shared/lib/private-upload";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  Badge,
  Button,
  Checkbox,
  DataState,
  Dialog,
  errorClass,
  FileInput,
  Select,
  Tabs,
  Textarea,
  useConfirm,
  useToast,
} from "@/shared/ui";
import {
  addTaskAssignees,
  getTaskProgress,
  getTaskThread,
  postTaskComment,
  remindTask,
  removeTaskAssignee,
  setTaskStatus,
  submitTask,
  taskFileUrl,
} from "../api/tasks-api";
import { AssigneePicker, selectionEmpty } from "./assignee-picker";

interface Props {
  task: TaskDto;
  canAssign: boolean;
  canSeeAll: boolean;
  people: TaskAssigneeDto[];
  groups: TaskAssigneeGroupsDto | null;
  onClose: () => void;
  onChanged: () => void;
}

type Filter = "all" | "pending" | "unsubmitted";

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="min-w-32 space-y-1">
      <div
        className="h-2 overflow-hidden rounded-full bg-surface-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label="Tiến độ"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted tabular-nums">
        {done}/{total} đã xong
      </p>
    </div>
  );
}

// Chi tiết một việc. Người giao: tiến độ từng người, lọc người chưa xong/chưa nộp, nhắc, thêm/gỡ người, tin chung, xem bài
// nộp. Người nhận: trạng thái riêng, tin chung, trao đổi với người giao, nộp kết quả (tệp ở kho riêng tư).
export function TaskDetail({ task, canAssign, canSeeAll, people, groups, onClose, onChanged }: Props) {
  const manager = canAssign || canSeeAll;
  return (
    <Dialog open onClose={onClose} size="lg" title={task.title} description={`Hạn ${formatDateTime(task.dueAt)} · giao bởi ${task.createdByName}`}>
      <div className="space-y-6">
        {task.description && <p className="whitespace-pre-line text-sm">{task.description}</p>}
        {task.myStatus && <AssigneeView task={task} onChanged={onChanged} />}
        {manager && <ManagerView task={task} canAssign={canAssign} people={people} groups={groups} onChanged={onChanged} />}
      </div>
    </Dialog>
  );
}

function ManagerView({ task, canAssign, people, groups, onChanged }: Omit<Props, "onClose" | "canSeeAll">) {
  const ask = useConfirm();
  const toast = useToast();
  const progress = useData(getTaskProgress, task.id);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [selection, setSelection] = useState<TaskAssigneeSelection>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const data = progress.data;
  const rows = useMemo(() => {
    const all = data?.assignees ?? [];
    if (filter === "pending") return all.filter((a) => !a.removed && !a.locked && a.status !== "DONE");
    if (filter === "unsubmitted") return all.filter((a) => !a.removed && !a.locked && a.submissions === 0);
    return all;
  }, [data, filter]);
  const existing = useMemo(() => new Set((data?.assignees ?? []).filter((a) => !a.removed).map((a) => a.userId)), [data]);
  const remindedToday = data?.remindedRecently ?? false;

  async function run(action: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (done) toast.success(done);
      progress.reload();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: TaskAssigneeRowDto) {
    const ok = await ask({
      title: `Gỡ ${row.fullName} khỏi việc?`,
      message: "Người này không còn thấy việc và không còn tính vào tiến độ. Bài nộp và trao đổi cũ vẫn được giữ.",
      confirmLabel: "Gỡ khỏi việc",
      tone: "danger",
    });
    if (ok) await run(() => removeTaskAssignee(task.id, row.userId), `Đã gỡ ${row.fullName}`);
  }

  return (
    <section className="space-y-4" aria-label="Tiến độ người nhận">
      <DataState loading={!data && !progress.error} error={progress.error} onRetry={progress.reload}>
        {data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ProgressBar done={data.task.doneCount} total={data.task.assigneeCount} />
              {canAssign && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || remindedToday || data.task.doneCount >= data.task.assigneeCount}
                    title={remindedToday ? `Đã nhắc lúc ${formatDateTime(data.lastRemindedAt!)}` : undefined}
                    onClick={() =>
                      run(async () => {
                        const r = await remindTask(task.id);
                        toast.success(`Đã nhắc ${r.reminded} người chưa xong`);
                      })
                    }
                  >
                    {remindedToday ? "Đã nhắc hôm nay" : "Nhắc những người chưa xong"}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}>
                    Thêm người nhận
                  </Button>
                </div>
              )}
            </div>
            {adding && (
              <div className="space-y-2">
                <AssigneePicker people={people} groups={groups} value={selection} onChange={setSelection} exclude={existing} />
                <Button
                  size="sm"
                  disabled={busy || selectionEmpty(selection)}
                  onClick={() =>
                    run(async () => {
                      await addTaskAssignees(task.id, selection);
                      setSelection({});
                      setAdding(false);
                    }, "Đã thêm người nhận")
                  }
                >
                  Thêm vào việc
                </Button>
              </div>
            )}
            {error && <p className={errorClass}>{error}</p>}
            <Tabs
              label="Lọc người nhận"
              value={filter}
              onChange={setFilter}
              items={[
                { id: "all", label: "Tất cả", count: data.assignees.length },
                { id: "pending", label: "Chưa xong" },
                { id: "unsubmitted", label: "Chưa nộp" },
              ]}
            >
              <ul className="divide-y divide-border">
                {rows.length === 0 && <li className="py-3 text-sm text-muted">Không có ai trong mục này.</li>}
                {rows.map((a) => (
                  <li key={a.userId} className="py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={a.removed || a.locked ? "text-muted line-through" : "font-medium"}>{a.fullName}</span>
                      {a.removed && <Badge>đã gỡ</Badge>}
                      {a.locked && <Badge tone="warning">đã khoá</Badge>}
                      <Badge tone={a.status === "DONE" ? "success" : a.status === "IN_PROGRESS" ? "primary" : "neutral"}>
                        {TASK_STATUS_NAMES[a.status]}
                      </Badge>
                      <span className="text-xs text-muted">
                        {a.submissions > 0 ? `${a.submissions} lần nộp, gần nhất ${formatDateTime(a.lastSubmittedAt!)}` : "chưa nộp"}
                      </span>
                      {canAssign && (
                        <span className="ml-auto flex gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setOpen(open === a.userId ? null : a.userId)}>
                            {open === a.userId ? "Đóng" : "Bài nộp và trao đổi"}
                          </Button>
                          {!a.removed && (
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove(a)}>
                              Gỡ
                            </Button>
                          )}
                        </span>
                      )}
                    </div>
                    {a.note && <p className="text-xs text-muted">Ghi chú: {a.note}</p>}
                    {canAssign && open === a.userId && (
                      <div className="mt-2 rounded-xl border border-border p-3">
                        <Thread taskId={task.id} userId={a.userId} onChanged={progress.reload} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Tabs>
            {canAssign && <BroadcastForm taskId={task.id} />}
          </>
        )}
      </DataState>
    </section>
  );
}

function BroadcastForm({ taskId }: { taskId: string }) {
  const toast = useToast();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await postTaskComment(taskId, body);
      setBody("");
      toast.success("Đã gửi tin chung cho mọi người nhận");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={send} className="space-y-2">
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Tin chung cho mọi người nhận</span>
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} maxLength={2000} required />
      </label>
      {error && <p className={errorClass}>{error}</p>}
      <Button type="submit" size="sm" disabled={pending || !body.trim()}>
        Gửi tin chung
      </Button>
    </form>
  );
}

function AssigneeView({ task, onChanged }: { task: TaskDto; onChanged: () => void }) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  async function change(status: SettableTaskStatus) {
    setError(null);
    try {
      await setTaskStatus(task.id, status);
      toast.success(`Đã chuyển sang "${TASK_STATUS_NAMES[status]}"`);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }
  return (
    <section className="space-y-4" aria-label="Phần việc của tôi">
      <label className="flex items-center gap-2 text-sm">
        <span className="font-medium">Trạng thái của tôi</span>
        <Select value={task.myStatus ?? "TODO"} onChange={(e) => change(e.target.value as SettableTaskStatus)} className="w-auto">
          {SETTABLE_TASK_STATUSES.map((s) => (
            <option key={s} value={s}>
              {TASK_STATUS_NAMES[s]}
            </option>
          ))}
        </Select>
      </label>
      {error && <p className={errorClass}>{error}</p>}
      <Thread taskId={task.id} onChanged={onChanged} />
    </section>
  );
}

function CommentList({ items, empty }: { items: TaskCommentDto[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-2">
      {items.map((c) => (
        <li key={c.id} className={`rounded-xl px-3 py-2 text-sm ${c.mine ? "bg-primary-soft" : "bg-surface-muted"}`}>
          <p className="text-xs text-muted">
            {c.authorName} · {formatDateTime(c.createdAt)}
          </p>
          <p className="whitespace-pre-line">{c.body}</p>
        </li>
      ))}
    </ul>
  );
}

// Luồng của một người nhận (bài nộp + trao đổi riêng) và tin chung. `userId` bỏ trống = luồng của chính người xem.
function Thread({ taskId, userId, onChanged }: { taskId: string; userId?: string; onChanged: () => void }) {
  const toast = useToast();
  const thread = useData(getTaskThread, useMemo(() => ({ id: taskId, userId }), [taskId, userId]));
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const data = thread.data;

  async function send(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await postTaskComment(taskId, body, userId);
      setBody("");
      thread.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  async function download(fileId: string) {
    try {
      downloadSigned((await taskFileUrl(taskId, fileId)).url);
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  return (
    <DataState loading={!data && !thread.error} error={thread.error} onRetry={thread.reload}>
      {data && (
        <div className="space-y-4">
          {data.broadcasts.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Tin chung của người giao</h3>
              <CommentList items={data.broadcasts} empty="" />
            </div>
          )}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Kết quả đã nộp</h3>
            {data.submissions.length === 0 && <p className="text-sm text-muted">Chưa nộp lần nào.</p>}
            <ul className="space-y-2">
              {data.submissions.map((s) => (
                <li key={s.id} className="rounded-xl border border-border px-3 py-2 text-sm">
                  <p className="text-xs text-muted">Nộp lúc {formatDateTime(s.createdAt)}</p>
                  {s.content && <p className="whitespace-pre-line">{s.content}</p>}
                  {s.files.length > 0 && (
                    <ul className="mt-1 flex flex-wrap gap-2">
                      {s.files.map((f) => (
                        <li key={f.id}>
                          <Button size="sm" variant="secondary" onClick={() => download(f.id)}>
                            Tải {f.filename} ({formatBytes(f.size)})
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
          {data.canSubmit && <SubmitForm taskId={taskId} onDone={() => (thread.reload(), onChanged())} />}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Trao đổi riêng</h3>
            <CommentList items={data.comments} empty="Chưa có trao đổi nào." />
            {data.canComment && (
              <form onSubmit={send} className="space-y-2">
                <Textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={2}
                  maxLength={2000}
                  aria-label="Nội dung trao đổi"
                  placeholder="Viết trao đổi…"
                  required
                />
                {error && <p className={errorClass}>{error}</p>}
                <Button type="submit" size="sm" disabled={pending || !body.trim()}>
                  Gửi
                </Button>
              </form>
            )}
          </div>
        </div>
      )}
    </DataState>
  );
}

function SubmitForm({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const files = data.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    const content = String(data.get("content") ?? "").trim() || null;
    if (files.length > TASK_SUBMISSION_MAX_FILES) return setError(`Tối đa ${TASK_SUBMISSION_MAX_FILES} tệp mỗi lần nộp`);
    if (!content && files.length === 0) return setError("Cần nội dung hoặc ít nhất một tệp");
    setError(null);
    try {
      const ids: string[] = [];
      for (const [i, file] of files.entries()) {
        setPending(`Đang tải tệp ${i + 1}/${files.length}…`);
        ids.push((await uploadPrivateFile(file, "TASK_SUBMISSION")).id);
      }
      setPending("Đang nộp…");
      await submitTask(taskId, { content, fileIds: ids, markDone: data.get("markDone") === "on" });
      form.reset();
      toast.success("Đã nộp kết quả");
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(null);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-xl border border-border p-3">
      <h3 className="text-sm font-semibold">Nộp kết quả</h3>
      <label className="block space-y-1 text-sm">
        <span>Nội dung ngắn</span>
        <Textarea name="content" rows={2} maxLength={2000} />
      </label>
      <FileInput
        name="files"
        multiple
        accept={TASK_SUBMISSION_MIME_TYPES.join(",")}
        label="Tệp đính kèm"
        hint={`Tối đa ${TASK_SUBMISSION_MAX_FILES} tệp, mỗi tệp ≤ 20 MB: PDF, Word, Excel hoặc ảnh. Tệp chỉ người giao xem được.`}
      />
      <Checkbox name="markDone" label="Đánh dấu tôi đã hoàn thành việc này" defaultChecked />
      {error && <p className={errorClass}>{error}</p>}
      <Button type="submit" size="sm" disabled={pending !== null}>
        {pending ?? "Nộp kết quả"}
      </Button>
    </form>
  );
}
