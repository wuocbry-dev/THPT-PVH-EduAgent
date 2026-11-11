import { formatDate } from "@/shared/lib/format";
import { getUpcomingEvents } from "../api/public-events";
import { CalendarDays, MapPin } from "lucide-react";
import { Alert, EmptyState } from "@/shared/ui";

const TIME_ZONE = "Asia/Ho_Chi_Minh";
const time = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
const part = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(iso).toLocaleDateString("vi-VN", { ...options, timeZone: TIME_ZONE });

// F15 – lịch sự kiện sắp tới trên website công khai. Đọc dữ liệu có cache nên đặt trong <Suspense>.
export async function UpcomingEvents() {
  const events = await getUpcomingEvents();

  if (events === null) {
    return <Alert tone="warning">Không tải được lịch sự kiện lúc này. Hãy tải lại trang sau ít phút.</Alert>;
  }
  if (events.length === 0) return <EmptyState icon={CalendarDays} title="Hiện chưa có sự kiện sắp tới">Lịch hoạt động mới sẽ được đăng tại đây.</EmptyState>;

  return (
    <ol className="space-y-3">
      {events.map((e) => {
        const sameDay = dayKey(e.startAt) === dayKey(e.endAt);
        return (
          <li key={e.id} className="flex gap-4 rounded-2xl border border-border bg-surface p-4 shadow-(--shadow-card)">
            <time dateTime={e.startAt} className="w-20 shrink-0 self-start rounded-xl border border-primary-soft-border bg-primary-soft p-2 text-center text-primary">
              <span className="block text-2xl leading-none font-bold tabular-nums">{part(e.startAt, { day: "2-digit" })}</span>
              <span className="block text-xs">Tháng {part(e.startAt, { month: "numeric" })}</span>
            </time>
            <div className="space-y-1">
              <h3 className="text-lg font-semibold text-navy">{e.title}</h3>
              <p className="text-sm text-muted">
                {sameDay
                  ? `${formatDate(e.startAt)} · ${time(e.startAt)} – ${time(e.endAt)}`
                  : `${formatDate(e.startAt)} ${time(e.startAt)} – ${formatDate(e.endAt)} ${time(e.endAt)}`}
              </p>
              {e.location && (
                <p className="flex items-center gap-1.5 text-sm text-muted">
                  <MapPin className="size-4 shrink-0" aria-hidden />
                  {e.location}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
