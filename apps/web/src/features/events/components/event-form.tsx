"use client";

import { AUDIENCE_NAMES, AUDIENCES, EVENT_REMIND_NAMES, EVENT_REMIND_OPTIONS, type Audience, type EventDto, type EventRemindOffset } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { useData } from "@/shared/lib/use-data";
import { fromDateTimeLocal, toDateTimeLocal } from "@/shared/lib/format";
import { createEvent, deleteEvent, getEventTargets, updateEvent } from "../api/events-api";
import { Button, Checkbox, DateTimeInput, errorClass, Input, Select, useConfirm } from "@/shared/ui";

// Bước 43: mốc nhắc mặc định khi thêm sự kiện mới (khớp `notify.event_default_offsets` mặc định "1440").
const DEFAULT_REMIND: number[] = [1440];

interface Props {
  // Có `event` thì là sửa, không thì là thêm mới với giờ gợi ý `defaultStart` (datetime-local).
  event?: EventDto;
  defaultStart?: string;
  onSaved: () => void;
  onCancel: () => void;
}

export function EventForm({ event, defaultStart, onSaved, onCancel }: Props) {
  const ask = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [audience, setAudience] = useState<Audience>(event?.audience ?? "SCHOOL");
  const targets = useData(getEventTargets, undefined);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body = {
      title: String(form.get("title")),
      location: String(form.get("location")) || null,
      startAt: fromDateTimeLocal(String(form.get("startAt"))),
      endAt: fromDateTimeLocal(String(form.get("endAt"))),
      audience,
      gradeLevel: audience === "GRADE" ? Number(form.get("gradeLevel")) : null,
      classId: audience === "CLASS" ? String(form.get("classId")) : null,
      // Bước 43: tối đa 2 mốc nhắc (bỏ trùng, bỏ "Không nhắc"); [] = không nhắc.
      remindOffsets: [...new Set([form.get("remind1"), form.get("remind2")].map(Number).filter((n) => n > 0))],
      important: form.get("important") === "on",
    };
    setPending(true);
    setError(null);
    try {
      if (event) await updateEvent(event.id, body);
      else await createEvent(body);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!event || !(await ask(`Xóa sự kiện "${event.title}"?`))) return;
    setPending(true);
    setError(null);
    try {
      await deleteEvent(event.id);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="max-w-xl space-y-4 rounded-xl border border-border p-4">
      <h2 className="text-lg font-semibold">{event ? "Sửa sự kiện" : "Thêm sự kiện"}</h2>
      <label className="block space-y-1 text-sm">
        <span>Tên sự kiện</span>
        <Input name="title" defaultValue={event?.title} required maxLength={255} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Địa điểm</span>
        <Input name="location" defaultValue={event?.location ?? ""} maxLength={255} />
      </label>
      <div className="flex flex-wrap gap-4">
        <label className="block space-y-1 text-sm">
          <span>Dành cho</span>
          <Select value={audience} onChange={(e) => setAudience(e.target.value as Audience)} className="w-auto">
            {AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {AUDIENCE_NAMES[a]}
              </option>
            ))}
          </Select>
        </label>
        {audience === "GRADE" && (
          <label className="block space-y-1 text-sm">
            <span>Khối</span>
            <Select name="gradeLevel" defaultValue={event?.gradeLevel ?? 10} className="w-auto">
              {[10, 11, 12].map((g) => (
                <option key={g} value={g}>
                  Khối {g}
                </option>
              ))}
            </Select>
          </label>
        )}
        {audience === "CLASS" && (
          <label className="block space-y-1 text-sm">
            <span>Lớp</span>
            <Select name="classId" required defaultValue={event?.classId ?? undefined} className="w-auto">
              {targets.data?.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      {audience !== "SCHOOL" && <p className="text-xs text-muted">Sự kiện này chỉ hiện trong cổng của đúng đối tượng, không hiện trên website công khai.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">
          <span>Bắt đầu</span>
          <DateTimeInput name="startAt" aria-label="Bắt đầu" defaultValue={event ? toDateTimeLocal(event.startAt) : defaultStart} required />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Kết thúc</span>
          <DateTimeInput name="endAt" aria-label="Kết thúc" defaultValue={event ? toDateTimeLocal(event.endAt) : undefined} required />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {[0, 1].map((i) => (
          <label key={i} className="block space-y-1 text-sm">
            <span>{i === 0 ? "Nhắc người tham dự" : "Nhắc thêm lần nữa"}</span>
            <Select name={`remind${i + 1}`} defaultValue={String((event ? event.remindOffsets : DEFAULT_REMIND)[i] ?? "")} className="w-auto">
              <option value="">{i === 0 ? "Không nhắc" : "Không"}</option>
              {EVENT_REMIND_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {EVENT_REMIND_NAMES[m as EventRemindOffset]}
                </option>
              ))}
            </Select>
          </label>
        ))}
      </div>
      <p className="text-xs text-muted">
        Nhắc qua Telegram (nếu đã liên kết) hoặc hộp thông báo và email đã xác minh của đúng đối tượng. Mốc đã qua lúc lưu sẽ bỏ qua; đổi giờ thì người đã được nhắc nhận thêm tin báo đổi giờ.
      </p>
      <Checkbox
        name="important"
        label="Đánh dấu quan trọng"
        description="Nhắc qua email cả với người đã liên kết Telegram. Dùng chung giới hạn tuần với thông báo quan trọng."
        defaultChecked={event?.important}
      />
      {error && <p className={errorClass}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {event ? "Lưu thay đổi" : "Thêm sự kiện"}
        </Button>
        <Button onClick={onCancel} variant="secondary">
          Hủy
        </Button>
        {event && (
          <Button disabled={pending} onClick={remove} variant="secondary">
            Xóa
          </Button>
        )}
      </div>
    </form>
  );
}
