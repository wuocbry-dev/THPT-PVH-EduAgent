import { formatDate } from "@/shared/lib/format";
import { cn } from "@/shared/ui";

// Ô ngày/tháng của sự kiện (trang chủ, hộp Lịch sự kiện của menu). Ngày theo giờ Việt Nam qua formatDate.
export function EventDateTile({ iso, small = false }: { iso: string; small?: boolean }) {
  const [day, month] = formatDate(iso).split("/");
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-xl bg-primary-soft text-primary", small ? "w-12 py-1.5" : "w-16 py-2")}>
      <span className={cn("leading-none font-bold tabular-nums", small ? "text-lg" : "text-2xl")}>{day}</span>
      <span className="text-xs font-medium">Tháng {Number(month)}</span>
    </span>
  );
}
