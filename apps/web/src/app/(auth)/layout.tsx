import { ArrowLeft, BookOpenCheck, CalendarClock, GraduationCap } from "lucide-react";
import Link from "next/link";
import { LogoPlaceholder, SCHOOL_SHORT_NAME } from "@/features/site";
import { Card, ThemeToggle } from "@/shared/ui";

const USES = [
  { Icon: CalendarClock, text: "Học sinh xem thời khoá biểu, điểm đã công bố và thông báo của lớp." },
  { Icon: BookOpenCheck, text: "Giáo viên nhập điểm, gửi thông báo lớp, soạn bài và ra đề trắc nghiệm ôn tập." },
  { Icon: GraduationCap, text: "Ban giám hiệu duyệt bài, theo dõi tiến độ nhập điểm và xếp thời khoá biểu." },
];

// Khung chung của đăng nhập, kích hoạt, quên/đặt lại mật khẩu, đã đăng xuất. Điểm nhấn giấy ô li của hệ thiết kế:
// - màn hình rộng: cột trái khối navy kẻ ô li sáng mờ (ai dùng hệ thống để làm gì), cột phải nền ô li có đường lề như vở;
// - điện thoại: một cột, logo ở trên, nền ô li nhạt.
// Trang con chỉ vẽ tiêu đề + form, không tự bọc thẻ.
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main id="noi-dung" className="grid flex-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className="relative hidden overflow-hidden bg-linear-to-b from-hero-from to-hero-to text-hero-foreground lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div aria-hidden className="paper-grid paper-grid-light absolute inset-0 [mask-image:none]" />
        <Link href="/" className="relative flex items-center gap-3 self-start rounded-xl font-semibold focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:outline-none">
          <LogoPlaceholder className="size-12" />
          <span className="text-lg leading-tight">
            {SCHOOL_SHORT_NAME}
            <span className="block text-sm font-normal opacity-90">Cổng thông tin điện tử</span>
          </span>
        </Link>
        <div className="relative max-w-md space-y-6">
          <p className="text-3xl leading-tight font-bold">Một tài khoản cho việc học, việc dạy và việc trường.</p>
          <ul className="space-y-4">
            {USES.map(({ Icon, text }) => (
              <li key={text} className="flex gap-3">
                <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative max-w-md text-sm opacity-90">
          Tài khoản do nhà trường cấp. Lần đầu dùng hệ thống, hãy kích hoạt bằng mã in trên phiếu tài khoản.
        </p>
      </section>

      <div className="paper-margin relative flex flex-col px-4 py-4 sm:px-8">
        <div aria-hidden className="paper-grid absolute inset-0" />
        <div className="relative flex items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Về trang chủ
          </Link>
          <ThemeToggle compact />
        </div>
        <div className="relative flex flex-1 flex-col items-center justify-center gap-6 py-8">
          <Link href="/" className="flex items-center gap-3 rounded-xl font-semibold text-navy focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:hidden">
            <LogoPlaceholder />
            <span className="leading-tight">
              {SCHOOL_SHORT_NAME}
              <span className="block text-xs font-normal text-muted">Cổng thông tin điện tử</span>
            </span>
          </Link>
          <Card className="w-full max-w-md space-y-6 p-6 shadow-(--shadow-raised) sm:p-8">{children}</Card>
        </div>
      </div>
    </main>
  );
}
