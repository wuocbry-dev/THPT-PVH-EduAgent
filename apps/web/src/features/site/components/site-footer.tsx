import { Mail, MapPin, Phone } from "lucide-react";
import Link from "next/link";
import { getSiteSettings } from "../api/get-site-settings";
import { DEFAULT_ADDRESS, PENDING, SCHOOL_NAME } from "../lib/school-info";
import { LogoPlaceholder } from "./logo-placeholder";
import { ACCOUNT_LINKS, PUBLIC_CONTAINER, PUBLIC_NAV } from "./public-nav";

const linkClass =
  "rounded-lg underline-offset-4 transition-colors duration-150 hover:underline focus-visible:ring-2 focus-visible:ring-band-foreground focus-visible:outline-none";

// Chân trang công khai: nền navy, chữ sáng (đạt AA ở cả hai chế độ). Đọc cấu hình công khai (có cache) nên đặt trong
// <Suspense>. Cột "Dành cho học sinh và giáo viên" là lối vào thay cho đăng ký (tài khoản do nhà trường cấp).
export async function SiteFooter() {
  const settings = await getSiteSettings();
  const name = settings["school.name"] ?? SCHOOL_NAME;
  const address = settings["school.address"] ?? DEFAULT_ADDRESS;
  const phone = settings["school.phone"];
  const email = settings["school.email"];

  return (
    <footer className="mt-16 bg-band text-band-foreground print:hidden">
      <div className={`${PUBLIC_CONTAINER} grid gap-10 py-12 text-sm sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr]`}>
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <LogoPlaceholder className="size-11" />
            <p className="text-base leading-snug font-semibold">{name}</p>
          </div>
          <ul className="space-y-2.5">
            <li className="flex gap-2.5">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
              {address}
            </li>
            <li className="flex gap-2.5">
              <Phone className="mt-0.5 size-4 shrink-0" aria-hidden />
              {phone ? (
                <a href={`tel:${phone.replace(/\s+/g, "")}`} className={linkClass}>
                  {phone}
                </a>
              ) : (
                <span>Điện thoại: {PENDING}</span>
              )}
            </li>
            <li className="flex gap-2.5">
              <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
              {email ? (
                <a href={`mailto:${email}`} className={`${linkClass} break-all`}>
                  {email}
                </a>
              ) : (
                <span>Email: {PENDING}</span>
              )}
            </li>
          </ul>
        </div>

        <nav aria-label="Liên kết nhanh" className="space-y-3">
          <p className="font-semibold">Trang của trường</p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
            {PUBLIC_NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={linkClass}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="Dành cho học sinh và giáo viên" className="space-y-3">
          <p className="font-semibold">Dành cho học sinh và giáo viên</p>
          <ul className="space-y-2">
            {ACCOUNT_LINKS.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={linkClass}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
          <p className="opacity-90">Tài khoản do nhà trường cấp. Lần đầu dùng hệ thống, hãy kích hoạt bằng mã trên phiếu tài khoản.</p>
        </nav>
      </div>
      <div className="border-t border-current/15">
        <p className={`${PUBLIC_CONTAINER} py-4 text-xs opacity-90`}>
          © {name}. Một số thông tin sẽ được cập nhật khi nhà trường công bố chính thức.
        </p>
      </div>
    </footer>
  );
}
