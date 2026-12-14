import {
  CalendarDays,
  GraduationCap,
  House,
  Library,
  Mail,
  Megaphone,
  Newspaper,
  School,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type PublicNavId =
  | "trang-chu"
  | "gioi-thieu"
  | "khoi-lop"
  | "tin-tuc"
  | "thong-bao"
  | "tuyen-sinh"
  | "lich-su-kien"
  | "thu-vien"
  | "lien-he";

export interface PublicNavItem {
  id: PublicNavId;
  href: string;
  label: string;
  // Một câu ngắn: cột trái của hộp thả xuống (≥ xl) và dòng mô tả trong ngăn kéo điện thoại.
  description: string;
  Icon: LucideIcon;
  // Tiền tố đường dẫn để tô mục đang xem khi khác href (Khối lớp: /khoi-lop/10 nhưng khớp mọi /khoi-lop/…).
  match?: string;
  // false: chỉ có ở ngăn kéo điện thoại và sitemap, không có trên menu ngang (Trang chủ – logo đã dẫn về trang chủ).
  desktop?: false;
}

// Menu trang công khai (bước 57). Thêm mục mới: khai `description` + `Icon`, và nội dung hộp ở mega/mega-panels.tsx.
// Khối lớp trỏ thẳng khối 10 (khối nhỏ nhất luôn có lớp từ năm học đầu); /khoi-lop gõ tay vẫn tự chuyển hướng.
export const PUBLIC_NAV: readonly PublicNavItem[] = [
  { id: "trang-chu", href: "/", label: "Trang chủ", description: "Tin mới, sự kiện và lối vào nhanh", Icon: House, desktop: false },
  { id: "gioi-thieu", href: "/gioi-thieu", label: "Giới thiệu", description: "Lịch sử, ý nghĩa tên trường, ban giám hiệu", Icon: School },
  {
    id: "khoi-lop",
    href: "/khoi-lop/10",
    match: "/khoi-lop",
    label: "Khối lớp",
    description: "Lớp học, môn học và tài liệu của từng khối",
    Icon: UsersRound,
  },
  { id: "tin-tuc", href: "/tin-tuc", label: "Tin tức", description: "Hoạt động, phong trào và học tập của trường", Icon: Newspaper },
  { id: "thong-bao", href: "/thong-bao", label: "Thông báo", description: "Thông báo chính thức của nhà trường", Icon: Megaphone },
  { id: "tuyen-sinh", href: "/tuyen-sinh", label: "Tuyển sinh", description: "Chỉ tiêu, điểm chuẩn và hồ sơ lớp 10", Icon: GraduationCap },
  { id: "lich-su-kien", href: "/lich-su-kien", label: "Lịch sự kiện", description: "Sự kiện toàn trường sắp diễn ra", Icon: CalendarDays },
  { id: "thu-vien", href: "/thu-vien", label: "Thư viện số", description: "Sách, sách nói, tài liệu ôn tập", Icon: Library },
  { id: "lien-he", href: "/lien-he", label: "Liên hệ", description: "Địa chỉ, điện thoại và gửi câu hỏi", Icon: Mail },
];

// Lối vào cho người dùng trong trường (không có đăng ký tự do: tài khoản do nhà trường cấp, lần đầu thì kích hoạt).
// `hint`: câu giải thích trong hộp Liên hệ của menu.
export const ACCOUNT_LINKS = [
  { href: "/dang-nhap", label: "Đăng nhập", hint: "Xem thời khoá biểu, điểm, thông báo của lớp" },
  { href: "/kich-hoat", label: "Kích hoạt tài khoản", hint: "Lần đầu dùng: nhập mã kích hoạt nhà trường phát" },
  { href: "/quen-mat-khau", label: "Quên mật khẩu", hint: "Lấy lại mật khẩu qua email, hoặc nhờ giáo viên chủ nhiệm" },
] as const;

// Khung ngang dùng chung cho header, nội dung và footer của trang công khai: mép trái/phải thẳng hàng.
export const PUBLIC_CONTAINER = "mx-auto w-full max-w-7xl px-4 sm:px-6";

// Mục đang mở: trang chủ chỉ khớp "/", các mục khác khớp cả trang con (/tin-tuc/abc).
export const isActiveHref = (href: string, pathname: string): boolean =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

export const isActiveItem = (item: Pick<PublicNavItem, "href" | "match">, pathname: string): boolean => isActiveHref(item.match ?? item.href, pathname);

// Menu ngang (≥ xl): mục đang mở có chữ màu primary và vạch dưới; mục đang mở hộp (data-open ở khung mục) chữ primary.
// Đệm ngang px-2 (thay px-2.5) để 8 mục + nút ▾ vừa một hàng ở 1280px.
// Menu dọc trong ngăn kéo: nền primary-soft.
export const navLinkClass = (active: boolean, vertical = false): string =>
  [
    "relative rounded-lg text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
    vertical ? "flex min-h-11 items-center px-3" : "inline-flex h-10 items-center px-2",
    active
      ? vertical
        ? "bg-primary-soft text-primary"
        : "text-primary after:absolute after:inset-x-2 after:-bottom-[0.6875rem] after:h-0.5 after:rounded-full after:bg-primary"
      : vertical
        ? "text-foreground hover:bg-surface-muted hover:text-primary"
        : "text-foreground group-data-open/nav:text-primary hover:bg-surface-muted hover:text-primary",
  ].join(" ");
