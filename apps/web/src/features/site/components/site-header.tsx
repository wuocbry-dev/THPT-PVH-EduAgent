import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { SCHOOL_SHORT_NAME } from "../lib/school-info";
import { LogoPlaceholder } from "./logo-placeholder";
import { navLinkClass, PUBLIC_CONTAINER, PUBLIC_NAV } from "./public-nav";
import { AccountMenu, HeaderShadow, MobileNav, NavLinks } from "./site-header-client";

export { PUBLIC_NAV };

// Header trang công khai: dính trên cùng, nền bề mặt mờ, có viền + bóng khi đã cuộn (HeaderShadow). Từ xl: menu hàng
// ngang + nút "Xem thêm" (tài khoản, giao diện); nhỏ hơn: nút ☰ mở ngăn kéo (menu, giao diện, tài khoản). Mục đang mở
// được tô (đọc usePathname nên nằm trong <Suspense>, fallback là menu không tô).
// `account`: khối tài khoản do layout truyền vào (feature auth đọc phiên, bọc <Suspense>), dùng chung cho cả hai menu.
export function SiteHeader({ account }: { account: ReactNode }) {
  const plain = PUBLIC_NAV.map((item) => (
    <Link key={item.href} href={item.href} className={navLinkClass(false)}>
      {item.label}
    </Link>
  ));

  return (
    <HeaderShadow>
      <div className={`${PUBLIC_CONTAINER} flex h-16 items-center gap-3`}>
        <Link href="/" className="flex items-center gap-3 rounded-xl font-semibold text-navy focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
          <LogoPlaceholder />
          <span className="leading-tight whitespace-nowrap">
            {SCHOOL_SHORT_NAME}
            <span className="block text-xs font-normal text-muted">Cổng thông tin điện tử</span>
          </span>
        </Link>

        <nav aria-label="Menu chính" className="ml-auto hidden items-center xl:flex">
          <Suspense fallback={plain}>
            <NavLinks />
          </Suspense>
        </nav>

        <div className="ml-auto flex items-center gap-2 xl:ml-3">
          <AccountMenu account={account} />
          <MobileNav account={account} />
        </div>
      </div>
    </HeaderShadow>
  );
}
