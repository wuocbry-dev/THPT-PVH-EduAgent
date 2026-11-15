"use client";

import { AssistantPageMark } from "@/shared/lib/assistant-page";
import {
  SETTABLE_TASK_STATUSES,
  TASK_PRIORITY_NAMES,
  TASK_STATUS_NAMES,
  TASK_STATUSES,
  type AuthMeDto,
  type SettableTaskStatus,
  type TaskAssigneeDto,
  type TaskAssigneeGroupsDto,
  type TaskDto,
} from "@pvh/shared";
import { useEffect, useState } from "react";
import { api } from "@/shared/lib/api-client";
import { formatDateTime } from "@/shared/lib/format";
import {
  deleteTask,
  getAssigneeGroups,
  listAssignees,
  listTasks,
  setTaskStatus,
  type TaskFilters,
} from "../api/tasks-api";
import { ProgressBar, TaskDetail } from "./task-detail";
import { TaskForm } from "./task-form";
import { Button, DateInput, EmptyState, errorClass, ErrorState, Select, Skeleton, Table, useConfirm } from "@/shared/ui";

type Editing = { mode: "create" } | { mode: "edit"; task: TaskDto } | null;

const EMPTY_FILTERS: TaskFilters = { assigneeId: "", status: "", dueFrom: "", dueTo: "" };
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// F14 – công việc và hạn chót. Giáo viên (chỉ task:read:own) chỉ thấy việc của mình; người có task:assign giao/sửa/xóa.
// Bước 37: một việc giao cho nhiều người (tổ, nhóm); mỗi người đổi trạng thái riêng, nộp kết quả ở mục Chi tiết.
export function TaskManager() {
  const ask = useConfirm();
  const [me, setMe] = useState<AuthMeDto | null>(null);
  const [assignees, setAssignees] = useState<TaskAssigneeDto[]>([]);
  const [groups, setGroups] = useState<TaskAssigneeGroupsDto | null>(null);
  // Mở chi tiết theo id: luôn lấy bản mới nhất trong danh sách (sau khi đổi trạng thái, nộp kết quả…).
  const [detailId, setDetailId] = useState<string | null>(null);
  // Bước 42: việc vừa xem giữ làm ngữ cảnh của chatbot sau khi đóng hộp chi tiết (hộp là modal, bong bóng không bấm được khi mở).
  const [focusTask, setFocusTask] = useState<{ id: string; title: string } | null>(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [tasks, setTasks] = useState<TaskDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [version, setVersion] = useState(0);

  const canAssign = me?.permissions.includes("task:assign") ?? false;
  const canSeeAll = me?.permissions.includes("task:read:all") ?? false;

  useEffect(() => {
    let current = true;
    api<AuthMeDto>("/auth/me")
      .then(async (user) => {
        if (!current) return;
        setMe(user);
        if (user.permissions.includes("task:assign") || user.permissions.includes("task:read:all")) {
          const list = await listAssignees();
          if (current) setAssignees(list);
        }
        if (user.permissions.includes("task:assign")) {
          const g = await getAssigneeGroups();
          if (current) setGroups(g);
        }
      })
      .catch((err) => current && setLoadError(errorText(err)));
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    listTasks(filters)
      .then((data) => {
        if (!current) return;
        setTasks(data);
        setLoadError(null);
      })
      .catch((err) => current && setLoadError(errorText(err)));
    return () => {
      current = false;
    };
  }, [filters, version]);

  const reload = () => setVersion((v) => v + 1);
  const detail = tasks?.find((t) => t.id === detailId) ?? null;
  const setFilter = (patch: Partial<TaskFilters>) => setFilters((f) => ({ ...f, ...patch }));

  async function changeStatus(task: TaskDto, status: SettableTaskStatus) {
    setError(null);
    try {
      const updated = await setTaskStatus(task.id, status);
      setTasks((cur) => cur && cur.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(task: TaskDto) {
    const ok = await ask({
      title: `Xóa công việc "${task.title}"?`,
      message:
        task.assigneeCount > 1
          ? `Việc của ${task.assigneeCount} người nhận sẽ bị xoá cùng mọi bài nộp, tệp đính kèm và trao đổi. Không hoàn tác được.`
          : "Việc sẽ bị xoá cùng bài nộp, tệp đính kèm và trao đổi. Không hoàn tác được.",
      confirmLabel: "Xóa công việc",
      tone: "danger",
    });
    if (!ok) return;
    setError(null);
    try {
      await deleteTask(task.id);
      reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <>
    <AssistantPageMark page={focusTask ? { kind: "task", ...focusTask } : null} />
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-2">
          {canSeeAll && (
            <label className="space-y-1 text-xs">
              <span className="block">Người phụ trách</span>
              <Select
                value={filters.assigneeId}
                onChange={(e) => setFilter({ assigneeId: e.target.value })}
                className="w-auto"
              >
                <option value="">Tất cả</option>
                {assignees.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.fullName}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label className="space-y-1 text-xs">
            <span className="block">Trạng thái</span>
            <Select
              value={filters.status}
              onChange={(e) => setFilter({ status: e.target.value as TaskFilters["status"] })}
              className="w-auto"
            >
              <option value="">Tất cả</option>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TASK_STATUS_NAMES[s]}
                </option>
              ))}
            </Select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="block">Hạn từ ngày</span>
            <DateInput value={filters.dueFrom} onValueChange={(dueFrom) => setFilter({ dueFrom })} className="w-auto" />
          </label>
          <label className="space-y-1 text-xs">
            <span className="block">đến ngày</span>
            <DateInput value={filters.dueTo} onValueChange={(dueTo) => setFilter({ dueTo })} className="w-auto" />
          </label>
          <Button onClick={() => setFilters(EMPTY_FILTERS)} variant="secondary">
            Xóa lọc
          </Button>
        </div>
        {canAssign && (
          <Button onClick={() => setEditing({ mode: "create" })} >
            Giao việc mới
          </Button>
        )}
      </div>

      {editing && canAssign && (
        <TaskForm
          key={editing.mode === "edit" ? editing.task.id : "create"}
          task={editing.mode === "edit" ? editing.task : undefined}
          assignees={assignees}
          groups={groups}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      {error && <p className={errorClass}>{error}</p>}
      {loadError && <ErrorState message={loadError} onRetry={reload} />}
      {tasks === null && !error && <Skeleton />}

      {tasks && (
        <Table className="min-w-[40rem]">
          <thead className="border-b border-border">
            <tr>
              <th className="py-2 pr-4">Công việc</th>
              <th className="py-2 pr-4">Người nhận</th>
              <th className="py-2 pr-4">Ưu tiên</th>
              <th className="py-2 pr-4">Hạn chót</th>
              <th className="py-2 pr-4">Trạng thái</th>
              <th className="py-2">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {tasks.map((task) => {
              // Người nhận đổi trạng thái riêng của mình; người giao (không phải người nhận) đổi cho cả việc.
              const mine = task.myStatus !== null;
              const mayChange = mine || canAssign;
              const shown = mine ? task.myStatus! : task.status;
              return (
                <tr key={task.id} className={task.status === "DONE" ? "text-muted" : ""}>
                  <td className="py-2 pr-4">
                    <span className="font-medium">{task.title}</span>
                    {task.description && <span className="block text-xs text-muted">{task.description}</span>}
                    <span className="block text-xs text-muted">Giao bởi {task.createdByName}</span>
                  </td>
                  <td className="py-2 pr-4">
                    {task.assigneeCount > 1 ? <ProgressBar done={task.doneCount} total={task.assigneeCount} /> : task.assigneeName}
                  </td>
                  <td className="py-2 pr-4">{TASK_PRIORITY_NAMES[task.priority]}</td>
                  <td className={`py-2 pr-4 ${task.overdue ? "font-semibold text-danger" : ""}`}>
                    {task.overdue && "Quá hạn · "}
                    {formatDateTime(task.dueAt)}
                    {task.completedAt && <span className="block text-xs font-normal text-muted">Xong {formatDateTime(task.completedAt)}</span>}
                  </td>
                  <td className="py-2 pr-4">
                    <Select
                      value={shown}
                      disabled={!mayChange}
                      title={!mine && canAssign && task.assigneeCount > 1 ? "Đổi cho mọi người nhận" : undefined}
                      onChange={(e) => changeStatus(task, e.target.value as SettableTaskStatus)}
                      aria-label={`Trạng thái: ${task.title}`}
                      className="w-auto"
                    >
                      {shown === "OVERDUE" && (
                        <option value="OVERDUE" disabled>
                          {TASK_STATUS_NAMES.OVERDUE}
                        </option>
                      )}
                      {SETTABLE_TASK_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {TASK_STATUS_NAMES[s]}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="py-2">
                    <div className="flex gap-3">
                      <Button size="sm" variant="ghost" onClick={() => {
                          setDetailId(task.id);
                          setFocusTask({ id: task.id, title: task.title });
                        }}>
                        Chi tiết
                      </Button>
                      {canAssign && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditing({ mode: "edit", task })}>
                            Sửa
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => remove(task)}>
                            Xóa
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {tasks.length === 0 && (
              <tr>
                <td colSpan={6} className="py-2">
                  <EmptyState title="Không có công việc nào." className="border-0">{canAssign ? "Đổi bộ lọc hoặc bấm Giao việc mới." : "Khi có việc được giao, việc sẽ hiện ở đây."}</EmptyState>
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      )}

      {detail && detailId && (
        <TaskDetail
          key={detail.id}
          task={detail}
          canAssign={canAssign}
          canSeeAll={canSeeAll}
          people={assignees}
          groups={groups}
          onClose={() => setDetailId(null)}
          onChanged={reload}
        />
      )}
    </div>
    </>
  );
}
