"use client";

import { audienceLabel, type AuthMeDto, type EventDto } from "@pvh/shared";
import { useEffect, useState } from "react";
import { api } from "@/shared/lib/api-client";
import { formatDateTime } from "@/shared/lib/format";
import { listEvents } from "../api/events-api";
import { eventsOnDay, monthGrid, WEEKDAYS } from "../lib/calendar";
import { EventForm } from "./event-form";
import { Button, ErrorState, Skeleton } from "@/shared/ui";

type Editing = { mode: "create"; start: string } | { mode: "edit"; event: EventDto } | null;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

// Sự kiện dành cho khối/lớp/nhân sự ghi rõ đối tượng; sự kiện toàn trường không ghi.
const audienceTag = (e: EventDto) => (e.audience === "SCHOOL" ? "" : `[${audienceLabel(e.audience, e.gradeLevel, e.className)}] `);

// F15 – lịch tháng. Ai đăng nhập cũng xem (sự kiện toàn trường và sự kiện đúng đối tượng của mình); người có post:approve thêm/sửa/xóa.
export function EventCalendar() {
  const [today] = useState(() => new Date());
  const [cursor, setCursor] = useState({ year: today.getFullYear(), month: today.getMonth() });
  const [events, setEvents] = useState<EventDto[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [version, setVersion] = useState(0);

  const grid = monthGrid(cursor.year, cursor.month);

  useEffect(() => {
    let current = true;
    api<AuthMeDto>("/auth/me")
      .then((me) => current && setCanEdit(me.permissions.includes("post:approve")))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    const days = monthGrid(cursor.year, cursor.month);
    const last = days[41].date;
    const from = days[0].date;
    const to = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
    listEvents(from.toISOString(), to.toISOString())
      .then((data) => {
        if (!current) return;
        setEvents(data);
        setError(null);
      })
      .catch((err) => current && setError(errorText(err)));
    return () => {
      current = false;
    };
  }, [cursor, version]);

  function go(delta: number) {
    const d = new Date(cursor.year, cursor.month + delta, 1);
    setCursor({ year: d.getFullYear(), month: d.getMonth() });
  }

  // Giờ gợi ý khi thêm sự kiện vào một ngày: 08:00.
  const startOf = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T08:00`;

  const monthEvents = (events ?? []).filter((e) => {
    const start = new Date(cursor.year, cursor.month, 1);
    const end = new Date(cursor.year, cursor.month + 1, 1);
    return new Date(e.startAt) < end && new Date(e.endAt) > start;
  });

  const navButton = "rounded-xl border border-border-strong px-3 py-1.5";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => go(-1)} className={navButton} aria-label="Tháng trước">
            ←
          </button>
          <h2 className="min-w-36 text-center text-lg font-semibold">
            Tháng {cursor.month + 1}/{cursor.year}
          </h2>
          <button type="button" onClick={() => go(1)} className={navButton} aria-label="Tháng sau">
            →
          </button>
          <button
            type="button"
            onClick={() => setCursor({ year: today.getFullYear(), month: today.getMonth() })}
            className={`${navButton} text-sm`}
          >
            Hôm nay
          </button>
        </div>
        {canEdit && (
          <Button
            
            onClick={() => setEditing({ mode: "create", start: startOf(today) })}
            
          >
            Thêm sự kiện
          </Button>
        )}
      </div>

      {editing && canEdit && (
        <EventForm
          key={editing.mode === "edit" ? editing.event.id : `new-${editing.start}`}
          event={editing.mode === "edit" ? editing.event : undefined}
          defaultStart={editing.mode === "create" ? editing.start : undefined}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setVersion((v) => v + 1);
          }}
        />
      )}

      {error && <ErrorState message={error} onRetry={() => setVersion((v) => v + 1)} />}
      {events === null && !error && <Skeleton />}

      {events && (
        <>
          {/* Màn hình vừa trở lên: lưới tháng. */}
          <div className="hidden sm:block">
            <div className="grid grid-cols-7 border-l border-t border-border text-xs">
              {WEEKDAYS.map((d) => (
                <div
                  key={d}
                  className="border-b border-r border-border bg-surface-muted p-1 text-center font-semibold"
                >
                  {d}
                </div>
              ))}
              {grid.map(({ date, inMonth }) => (
                <div
                  key={date.toISOString()}
                  className={`min-h-24 space-y-1 border-b border-r border-border p-1 ${
                    inMonth ? "" : "bg-surface-muted text-muted"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`px-1 ${sameDay(date, today) ? "rounded-full bg-primary font-bold text-primary-foreground" : ""}`}>
                      {date.getDate()}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        title="Thêm sự kiện vào ngày này"
                        aria-label={`Thêm sự kiện ngày ${date.getDate()}/${date.getMonth() + 1}`}
                        onClick={() => setEditing({ mode: "create", start: startOf(date) })}
                        className="grid size-6 place-items-center rounded-full text-muted hover:bg-primary-soft hover:text-primary focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                      >
                        +
                      </button>
                    )}
                  </div>
                  {eventsOnDay(events, date).map((e) => (
                    <button
                      type="button"
                      key={e.id}
                      disabled={!canEdit}
                      title={`${e.title}\n${formatDateTime(e.startAt)} – ${formatDateTime(e.endAt)}${e.location ? `\n${e.location}` : ""}`}
                      onClick={() => setEditing({ mode: "edit", event: e })}
                      className="mt-1 block w-full truncate rounded-lg bg-primary px-1.5 py-0.5 text-left text-xs font-medium text-primary-foreground hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default"
                    >
                      {audienceTag(e)}
                      {e.title}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>

          {/* Điện thoại: danh sách sự kiện trong tháng. */}
          <ul className="space-y-2 sm:hidden">
            {monthEvents.map((e) => (
              <li key={e.id} className="rounded-xl border border-border p-3">
                <p className="font-medium">
                  {audienceTag(e)}
                  {e.title}
                </p>
                <p className="text-xs text-muted">
                  {formatDateTime(e.startAt)} – {formatDateTime(e.endAt)}
                  {e.location ? ` · ${e.location}` : ""}
                </p>
                {canEdit && (
                  <Button variant="ghost" className="mt-1" onClick={() => setEditing({ mode: "edit", event: e })}>
                    Sửa
                  </Button>
                )}
              </li>
            ))}
            {monthEvents.length === 0 && <li className="text-sm text-muted">Không có sự kiện nào trong tháng.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
