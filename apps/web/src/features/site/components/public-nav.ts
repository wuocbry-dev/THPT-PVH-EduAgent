export const PUBLIC_NAV = [
  { href: "/", label: "Trang chủ" },
  { href: "/gioi-thieu", label: "Giới thiệu" },
  { href: "/tin-tuc", label: "Tin tức" },
  { href: "/thong-bao", label: "Thông báo" },
  { href: "/tuyen-sinh", label: "Tuyển sinh" },
  { href: "/lich-su-kien", label: "Lịch sự kiện" },
  { href: "/thu-vien", label: "Thư viện số" },
  { href: "/lien-he", label: "Liên hệ" },
] as const;

// Lối vào cho người dùng trong trường (không có đăng ký tự do: tài khoản do nhà trường cấp, lần đầu thì kích hoạt).
export const ACCOUNT_LINKS = [
  { href: "/dang-nhap", label: "Đăng nhập" },
  { href: "/kich-hoat", label: "Kích hoạt tài khoản" },
  { href: "/quen-mat-khau", label: "Quên mật khẩu" },
] as const;

// Khung ngang dùng chung cho header, nội dung và footer của trang công khai: mép trái/phải thẳng hàng.
export const PUBLIC_CONTAINER = "mx-auto w-full max-w-7xl px-4 sm:px-6";

// Mục đang mở: trang chủ chỉ khớp "/", các mục khác khớp cả trang con (/tin-tuc/abc).
export const isActiveHref = (href: string, pathname: string): boolean =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

// Menu ngang (≥ xl): mục đang mở có chữ màu primary và vạch dưới; menu dọc trong ngăn kéo: nền primary-soft.
export const navLinkClass = (active: boolean, vertical = false): string =>
  [
    "relative rounded-lg text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
    vertical ? "flex min-h-11 items-center px-3" : "inline-flex h-10 items-center px-2.5",
    active
      ? vertical
        ? "bg-primary-soft text-primary"
        : "text-primary after:absolute after:inset-x-2.5 after:-bottom-[0.6875rem] after:h-0.5 after:rounded-full after:bg-primary"
      : "text-foreground hover:bg-surface-muted hover:text-primary",
  ].join(" ");
