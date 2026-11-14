"use client";

import {
  TASK_PRIORITIES,
  TASK_PRIORITY_NAMES,
  type TaskAssigneeDto,
  type TaskAssigneeGroupsDto,
  type TaskAssigneeSelection,
  type TaskDto,
  type TaskPriority,
} from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { fromDateTimeLocal, toDateTimeLocal } from "@/shared/lib/format";
import { createTask, updateTask } from "../api/tasks-api";
import { AssigneePicker, selectionEmpty } from "./assignee-picker";
import { Button, DateTimeInput, errorClass, Input, Select, Textarea } from "@/shared/ui";

interface Props {
  // Có `task` thì là sửa, không thì là giao việc mới.
  task?: TaskDto;
  assignees: TaskAssigneeDto[];
  groups: TaskAssigneeGroupsDto | null;
  onSaved: () => void;
  onCancel: () => void;
}

// Giao việc mới (cho từng người, cả tổ, nhóm) hoặc sửa việc: chỉ người có task:assign thấy form này.
// Việc nhiều người: thêm/gỡ người nhận ở trang tiến độ, không đổi ở đây.
export function TaskForm({ task, assignees, groups, onSaved, onCancel }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [selection, setSelection] = useState<TaskAssigneeSelection>({});
  const single = task ? task.assigneeCount <= 1 : false;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const common = {
      title: String(form.get("title")),
      description: String(form.get("description")) || null,
      priority: String(form.get("priority")) as TaskPriority,
      dueAt: fromDateTimeLocal(String(form.get("dueAt"))),
    };
    if (!task && selectionEmpty(selection)) {
      setError("Chưa chọn người nhận");
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (task) await updateTask(task.id, single ? { ...common, assigneeId: String(form.get("assigneeId")) } : common);
      else await createTask({ ...common, assignees: selection });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="max-w-2xl space-y-4 rounded-2xl border border-border p-4">
      <h2 className="text-lg font-semibold">{task ? "Sửa công việc" : "Giao việc mới"}</h2>
      <label className="block space-y-1 text-sm">
        <span>Tên công việc</span>
        <Input name="title" defaultValue={task?.title} required maxLength={255} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Mô tả</span>
        <Textarea name="description" defaultValue={task?.description ?? ""} rows={3} maxLength={5000} />
      </label>
      {!task && <AssigneePicker people={assignees} groups={groups} value={selection} onChange={setSelection} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {task && single && (
          <label className="block space-y-1 text-sm">
            <span>Người phụ trách</span>
            <Select name="assigneeId" defaultValue={task.assigneeId} required>
              {assignees.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.fullName}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="block space-y-1 text-sm">
          <span>Mức ưu tiên</span>
          <Select name="priority" defaultValue={task?.priority ?? "MEDIUM"}>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {TASK_PRIORITY_NAMES[p]}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {task && !single && (
        <p className="text-sm text-muted">Việc có {task.assigneeCount} người nhận: thêm hoặc gỡ người ở mục Chi tiết.</p>
      )}
      <label className="block space-y-1 text-sm">
        <span>Hạn chót</span>
        <DateTimeInput name="dueAt" aria-label="Hạn chót" defaultValue={task ? toDateTimeLocal(task.dueAt) : ""} required />
      </label>
      {error && <p className={errorClass}>{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {task ? "Lưu thay đổi" : "Giao việc"}
        </Button>
        <Button onClick={onCancel} variant="secondary">
          Hủy
        </Button>
      </div>
    </form>
  );
}
