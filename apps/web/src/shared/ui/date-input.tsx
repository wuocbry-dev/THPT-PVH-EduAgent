"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "./cn";
import { Input } from "./field";

// Ô ngày/giờ tiếng Việt thay cho <input type="date|time|datetime-local"> (ô gốc hiện chữ theo ngôn ngữ máy, vd. mm/dd/yyyy, AM/PM).
// - Ngày gõ dạng dd/mm/yyyy (chấp nhận 7/11/2026, 07-11-2026, 07112026) hoặc chọn trên lịch (T2 → CN, phím mũi tên).
// - Giờ 24 giờ dạng HH:mm (chấp nhận 7:30, 0730, 7h30).
// - Giá trị trao đổi giữ đúng dạng của ô gốc: "yyyy-MM-dd", "HH:mm", "yyyy-MM-ddTHH:mm" (rỗng = ""), nên form vẫn đọc bằng
//   FormData qua `name` (ô ẩn) và API không đổi. Kiểm tra hợp lệ bằng setCustomValidity với lời nhắc tiếng Việt.
// - Dùng có kiểm soát (`value` + `onValueChange`) hoặc không (`defaultValue`, form.reset() đưa về giá trị ban đầu).

type Common = {
  id?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  dense?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
};

type ValueProps = { value?: string; defaultValue?: string; onValueChange?: (value: string) => void };

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const WEEKDAY_NAMES = ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy", "Chủ nhật"];

export function showDay(iso: string): string {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : "";
}

// "7/11/2026" → "2026-11-07"; sai thì null.
export function parseDay(text: string): string | null {
  const t = text.trim();
  const m = t.match(/^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4})$/) ?? t.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1900 || date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return isoOf(y, mo, d);
}

// "7:30" | "0730" | "7h30" | "7" → "07:30" / "07:00"; sai thì null.
export function parseTime(text: string): string | null {
  const t = text.trim().toLowerCase();
  const m = t.match(/^(\d{1,2})(?:[:h.\s]?(\d{2}))?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}

function todayIso(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Giá trị có kiểm soát hoặc không; form.reset() đưa ô không kiểm soát về giá trị ban đầu.
function useValue({ value, defaultValue = "", onValueChange }: ValueProps, ref: React.RefObject<HTMLInputElement | null>) {
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;
  const set = (v: string) => {
    if (value === undefined) setInner(v);
    onValueChange?.(v);
  };
  useEffect(() => {
    const form = ref.current?.form;
    if (!form || value !== undefined) return;
    const onReset = () => setInner(defaultValue);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [ref, value, defaultValue]);
  return [current, set] as const;
}

// Ô chữ giữ nội dung người đang gõ; giá trị ngoài đổi (chọn trên lịch, reset, cha đặt lại) thì hiện lại cho khớp.
function useText(current: string, show: (v: string) => string, parse: (t: string) => string | null) {
  const [text, setText] = useState(() => show(current));
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    if ((parse(text) ?? "") !== current) setText(show(current));
  }
  return [text, setText] as const;
}

export function DateInput({
  min,
  max,
  className,
  dense,
  ...props
}: Common & ValueProps & { min?: string; max?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [current, set] = useValue(props, ref);
  const [text, setText] = useText(current, showDay, parseDay);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popupId = useId();

  const parsed = text.trim() ? parseDay(text) : "";
  const message =
    parsed === null
      ? "Ngày không hợp lệ. Nhập theo dạng ngày/tháng/năm, ví dụ 07/11/2026."
      : !parsed
        ? props.required
          ? "Vui lòng nhập ngày."
          : ""
        : min && parsed < min
          ? `Ngày phải từ ${showDay(min)} trở đi.`
          : max && parsed > max
            ? `Ngày phải trước hoặc bằng ${showDay(max)}.`
            : "";

  useEffect(() => {
    ref.current?.setCustomValidity(message);
  }, [message]);

  function onText(t: string) {
    setText(t);
    const p = t.trim() ? parseDay(t) : "";
    if (p !== null && p !== current) set(p);
  }

  return (
    <span className={cn("relative flex items-center", className)}>
      <Input
        ref={ref}
        id={props.id}
        dense={dense}
        inputMode="numeric"
        autoComplete="off"
        placeholder="dd/mm/yyyy"
        value={text}
        disabled={props.disabled}
        required={props.required}
        aria-label={props["aria-label"]}
        aria-describedby={props["aria-describedby"]}
        aria-invalid={text.trim() !== "" && parsed === null ? true : undefined}
        onChange={(e) => onText(e.target.value)}
        onBlur={() => parsed && setText(showDay(parsed))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && e.altKey) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={cn("w-full pr-10 tabular-nums", dense ? "min-w-32" : "min-w-36")}
      />
      {props.name && <input type="hidden" name={props.name} value={current} />}
      <button
        ref={button}
        type="button"
        disabled={props.disabled}
        aria-label="Chọn ngày trên lịch"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        onClick={() => setOpen((o) => !o)}
        className="absolute right-1 grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-muted hover:text-foreground disabled:opacity-50"
      >
        <CalendarDays className="size-4" aria-hidden />
      </button>
      {open && (
        <CalendarPopup
          id={popupId}
          anchor={ref}
          value={parsed || current}
          min={min}
          max={max}
          required={props.required}
          onPick={(v) => {
            set(v);
            setText(showDay(v));
            setOpen(false);
            ref.current?.focus();
          }}
          onClose={(refocus) => {
            setOpen(false);
            if (refocus) button.current?.focus();
          }}
        />
      )}
    </span>
  );
}

function CalendarPopup({
  id,
  anchor,
  value,
  min,
  max,
  required,
  onPick,
  onClose,
}: {
  id: string;
  anchor: React.RefObject<HTMLInputElement | null>;
  value: string;
  min?: string;
  max?: string;
  required?: boolean;
  onPick: (v: string) => void;
  onClose: (refocus: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const today = todayIso();
  const [focus, setFocus] = useState(value || today);
  const [y, m] = focus.split("-").map(Number) as [number, number];
  const titleId = `${id}-title`;

  // Lớp trên cùng (Popover API) nên không bị khung cuộn/hộp thoại cắt; đặt ngay dưới ô, không tràn mép màn hình.
  useLayoutEffect(() => {
    const el = box.current;
    const input = anchor.current;
    if (!el || !input) return;
    el.showPopover?.();
    const place = () => {
      const r = input.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      const below = r.bottom + 4;
      const top = below + h > window.innerHeight - 8 && r.top - h - 4 > 8 ? r.top - h - 4 : below;
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);

  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchor.current?.parentElement?.contains(t)) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [anchor, onClose]);

  const shift = (days: number) => {
    const d = new Date(Date.UTC(y, m - 1, Number(focus.split("-")[2]) + days));
    setFocus(isoOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()));
  };
  const shiftMonth = (months: number) => {
    const day = Number(focus.split("-")[2]);
    const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
    const d = new Date(Date.UTC(y, m - 1 + months, Math.min(day, last)));
    setFocus(isoOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()));
  };
  const allowed = (iso: string) => (!min || iso >= min) && (!max || iso <= max);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, () => void> = {
      ArrowLeft: () => shift(-1),
      ArrowRight: () => shift(1),
      ArrowUp: () => shift(-7),
      ArrowDown: () => shift(7),
      PageUp: () => shiftMonth(e.shiftKey ? -12 : -1),
      PageDown: () => shiftMonth(e.shiftKey ? 12 : 1),
      Home: () => shift(-((new Date(Date.UTC(y, m - 1, Number(focus.split("-")[2]))).getUTCDay() + 6) % 7)),
      End: () => shift(6 - ((new Date(Date.UTC(y, m - 1, Number(focus.split("-")[2]))).getUTCDay() + 6) % 7)),
      Escape: () => onClose(true),
    };
    const run = keys[e.key];
    if (!run) return;
    // Esc không lan ra <dialog> bên ngoài (không đóng luôn hộp thoại).
    e.preventDefault();
    e.stopPropagation();
    if (e.key !== "Escape" && !(e.target as HTMLElement).dataset.day) return;
    run();
  }

  // Lưới 6 tuần bắt đầu từ thứ hai.
  const first = new Date(Date.UTC(y, m - 1, 1));
  const start = new Date(Date.UTC(y, m - 1, 1 - ((first.getUTCDay() + 6) % 7)));
  const weeks = Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime() + (w * 7 + i) * 86_400_000);
      return { iso: isoOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), day: d.getUTCDate(), inMonth: d.getUTCMonth() === m - 1, weekday: i };
    }),
  );

  return (
    <div
      ref={box}
      id={id}
      popover="manual"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      onKeyDown={onKey}
      className="fixed m-0 w-72 rounded-2xl border border-border bg-surface p-3 text-foreground shadow-lg [inset:auto]"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <button type="button" aria-label="Tháng trước" onClick={() => shiftMonth(-1)} className="grid size-9 place-items-center rounded-lg hover:bg-surface-muted">
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <p id={titleId} aria-live="polite" className="text-sm font-semibold">
          Tháng {m}/{y}
        </p>
        <button type="button" aria-label="Tháng sau" onClick={() => shiftMonth(1)} className="grid size-9 place-items-center rounded-lg hover:bg-surface-muted">
          <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>
      <table role="grid" aria-labelledby={titleId} className="w-full border-collapse text-center text-sm">
        <thead>
          <tr>
            {WEEKDAYS.map((w, i) => (
              <th key={w} scope="col" abbr={WEEKDAY_NAMES[i]} className="pb-1 text-xs font-medium text-muted">
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]!.iso}>
              {week.map((c) => {
                const selected = c.iso === value;
                const ok = allowed(c.iso);
                return (
                  <td key={c.iso} aria-selected={selected} className="p-0.5">
                    <button
                      type="button"
                      data-day={c.iso}
                      tabIndex={c.iso === focus ? 0 : -1}
                      disabled={!ok}
                      aria-current={c.iso === today ? "date" : undefined}
                      aria-label={`${WEEKDAY_NAMES[c.weekday]}, ${showDay(c.iso)}`}
                      onClick={() => onPick(c.iso)}
                      className={cn(
                        "grid size-9 w-full place-items-center rounded-lg tabular-nums transition-colors duration-150",
                        selected ? "bg-primary text-primary-foreground" : "hover:bg-primary-soft",
                        !c.inMonth && !selected && "text-muted",
                        c.iso === today && !selected && "font-bold text-primary ring-1 ring-primary/40",
                        "disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent",
                      )}
                    >
                      {c.day}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex justify-between gap-2 border-t border-border pt-2 text-sm">
        <button
          type="button"
          disabled={!allowed(today)}
          onClick={() => onPick(today)}
          className="rounded-lg px-2 py-1.5 font-medium text-primary hover:bg-primary-soft disabled:opacity-40"
        >
          Hôm nay
        </button>
        {!required && (
          <button type="button" onClick={() => onPick("")} className="rounded-lg px-2 py-1.5 text-muted hover:bg-surface-muted">
            Xoá ngày
          </button>
        )}
        <button type="button" onClick={() => onClose(true)} className="rounded-lg px-2 py-1.5 text-muted hover:bg-surface-muted">
          Đóng
        </button>
      </div>
    </div>
  );
}

export function TimeInput({ className, dense, ...props }: Common & ValueProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [current, set] = useValue(props, ref);
  const [text, setText] = useText(current, (v) => v, parseTime);
  const parsed = text.trim() ? parseTime(text) : "";
  const message =
    parsed === null ? "Giờ không hợp lệ. Nhập theo dạng giờ:phút (24 giờ), ví dụ 07:30." : !parsed && props.required ? "Vui lòng nhập giờ." : "";

  useEffect(() => {
    ref.current?.setCustomValidity(message);
  }, [message]);

  return (
    <>
      <Input
        ref={ref}
        id={props.id}
        dense={dense}
        inputMode="numeric"
        autoComplete="off"
        placeholder="hh:mm"
        value={text}
        disabled={props.disabled}
        required={props.required}
        aria-label={props["aria-label"]}
        aria-describedby={props["aria-describedby"]}
        aria-invalid={parsed === null ? true : undefined}
        onChange={(e) => {
          setText(e.target.value);
          const p = e.target.value.trim() ? parseTime(e.target.value) : "";
          if (p !== null && p !== current) set(p);
        }}
        onBlur={() => parsed && setText(parsed)}
        className={cn("tabular-nums", /\bw-/.test(className ?? "") ? className : cn("w-24", className))}
      />
      {props.name && <input type="hidden" name={props.name} value={current} />}
    </>
  );
}

// Ngày + giờ (giờ Việt Nam). Chỉ có giá trị khi đủ cả hai phần.
export function DateTimeInput({ className, dense, ...props }: Common & ValueProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [current, set] = useValue(props, ref);
  const [day, setDay] = useState(current.slice(0, 10));
  const [time, setTime] = useState(current.slice(11, 16));
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    if (current !== (day && time ? `${day}T${time}` : "")) {
      setDay(current.slice(0, 10));
      setTime(current.slice(11, 16));
    }
  }
  const update = (d: string, t: string) => {
    setDay(d);
    setTime(t);
    const next = d && t ? `${d}T${t}` : "";
    if (next !== current) set(next);
  };
  const label = props["aria-label"];

  return (
    <span className={cn("flex flex-wrap items-center gap-2", className)}>
      <DateInput
        id={props.id}
        dense={dense}
        value={day}
        required={props.required || Boolean(time)}
        disabled={props.disabled}
        aria-label={label ? `${label} – ngày` : "Ngày"}
        aria-describedby={props["aria-describedby"]}
        onValueChange={(d) => update(d, time)}
        className="w-40"
      />
      <TimeInput
        dense={dense}
        value={time}
        required={props.required || Boolean(day)}
        disabled={props.disabled}
        aria-label={label ? `${label} – giờ` : "Giờ"}
        onValueChange={(t) => update(day, t)}
      />
      <input ref={ref} type="hidden" name={props.name} value={current} />
    </span>
  );
}
