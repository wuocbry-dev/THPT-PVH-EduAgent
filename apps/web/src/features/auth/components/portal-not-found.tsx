import { PORTAL_INFO, type Portal } from "@pvh/shared";
import { SearchX } from "lucide-react";
import Link from "next/link";
import { buttonStyles } from "@/shared/ui";

// Trang 404 riêng của từng cổng (hiện trong khung của cổng): nói rõ chuyện gì và đưa về trang tổng quan của cổng.
export function PortalNotFound({ portal }: { portal: Portal }) {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4 py-8">
      {/* not-found không khai metadata được: React 19 tự đưa <title> lên <head>. */}
      <title>Không tìm thấy trang | THPT Phan Văn Hớn</title>
      <span className="grid size-12 place-items-center rounded-full bg-primary-soft text-primary">
        <SearchX className="size-6" aria-hidden />
      </span>
      <h1 className="text-2xl font-bold text-navy">Không tìm thấy trang</h1>
      <p className="text-muted">
        Trang bạn mở không có trong cổng {PORTAL_INFO[portal].name}, hoặc đường dẫn đã thay đổi. Hãy chọn mục cần dùng ở menu bên trái.
      </p>
      <Link href={PORTAL_INFO[portal].path} className={buttonStyles()}>
        Về trang tổng quan của cổng
      </Link>
    </div>
  );
}
