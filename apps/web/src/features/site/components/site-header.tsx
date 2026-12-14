import Link from "next/link";
import type { ReactNode } from "react";
import { SCHOOL_SHORT_NAME } from "../lib/school-info";
import { LogoPlaceholder } from "./logo-placeholder";
import { megaPanels } from "./mega/mega-panels";
import { MegaNav } from "./mega-nav";
import { PUBLIC_CONTAINER, PUBLIC_NAV } from "./public-nav";
import { AccountMenu, HeaderShadow, MobileNav } from "./site-header-client";

export { PUBLIC_NAV };

// Header trang công khai: dính trên cùng, nền bề mặt mờ, có viền + bóng khi đã cuộn (HeaderShadow). Từ xl: menu hàng
// ngang có hộp thả xuống (MegaNav, bước 57) + nút "Xem thêm" (tài khoản, giao diện); nhỏ hơn: nút ☰ mở ngăn kéo (menu
// kèm dòng mô tả, giao diện, tài khoản). Nội dung hộp dựng ở server (megaPanels: dữ liệu `use cache`, mỗi hộp một
// <Suspense>), đóng/mở ở client; mục đang xem tô trong liên kết nhỏ đọc usePathname (<Suspense> riêng).
// `account`: khối tài khoản do layout truyền vào (feature auth đọc phiên, bọc <Suspense>), dùng chung cho cả hai menu.
export function SiteHeader({ account }: { account: ReactNode }) {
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

        {/* Không đặt "relative" ở nav/mục: hộp thả xuống định vị theo <header> dính để rộng hết khung trang. */}
        <nav aria-label="Menu chính" className="ml-auto hidden xl:flex">
          <MegaNav panels={megaPanels()} />
        </nav>

        <div className="ml-auto flex items-center gap-2 xl:ml-3">
          <AccountMenu account={account} />
          <MobileNav account={account} />
        </div>
      </div>
    </HeaderShadow>
  );
}
