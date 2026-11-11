import type { HTMLAttributes } from "react";
import { cn } from "./cn";

// Thẻ, khung: rounded-2xl, viền nhạt, gần như phẳng. Trong cổng chỉ dùng thẻ cho thứ đứng riêng được (một ô "việc cần
// làm", một biểu mẫu ngắn, một kết quả); nhóm nội dung thường dùng <Section> (tiêu đề + đường phân cách), không lồng thẻ.
export const cardClass = "rounded-2xl border border-border bg-surface shadow-(--shadow-card)";

// `padding={false}` khi bên trong tự lo khoảng đệm (vd. bảng, danh sách sát mép).
export function Card({ className, padding = true, ...props }: HTMLAttributes<HTMLDivElement> & { padding?: boolean }) {
  return <div className={cn(cardClass, padding && "p-4 md:p-5", className)} {...props} />;
}
