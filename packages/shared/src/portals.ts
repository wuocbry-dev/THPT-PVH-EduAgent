import type { Permission, Role } from './roles.js';

// Các cổng giao diện theo vai trò (bước 15). Web (proxy, menu, chuyển hướng sau đăng nhập) và API (dựng liên kết
// tới trang quản trị trong Telegram) dùng chung bảng này. Thứ tự trong PORTALS cũng là thứ tự ưu tiên khi chọn cổng chính.
export const PORTALS = ['admin', 'bgh', 'bien-tap', 'thu-thu', 'giao-vien', 'hoc-sinh'] as const;
export type Portal = (typeof PORTALS)[number];

export interface PortalNavItem {
  // Phần đường dẫn sau cổng ('' là trang tổng quan). Mỗi mục ứng với một thư mục trang trong apps/web/src/app/<cổng>/.
  slug: string;
  label: string;
  // Hiện mục khi người dùng có ít nhất một quyền trong danh sách; bỏ trống = hiện cho mọi người trong cổng.
  permissions?: readonly Permission[];
  // Tiêu đề nhóm: menu hiện tiêu đề (bấm để thu/mở, bước 56) mỗi khi nhóm đổi so với mục trước, nên mỗi nhóm phải LIỀN
  // MỘT KHỐI. Mục đầu ('') không nhóm. Mục mới cần icon ở apps/web/src/features/auth/components/nav-icons.ts.
  group?: string;
  // Chỉ hiện với giáo viên đang chủ nhiệm ít nhất một lớp (giáo viên chủ nhiệm không phải vai trò). Chỉ là ẩn giao
  // diện: vào thẳng đường dẫn vẫn mở được trang (hiện trạng thái rỗng), API vẫn kiểm tra quyền như cũ.
  homeroomOnly?: boolean;
  // Bước 41: chỉ hiện khi Trợ lý học tập đang bật (agent.students_enabled). Chỉ là ẩn giao diện; API vẫn chặn (423).
  studyOnly?: boolean;
}

export interface PortalInfo {
  path: string; // '/admin'
  name: string; // tên tiếng Việt
  roles: readonly Role[]; // vai trò được vào
  nav: readonly PortalNavItem[];
}

const ACCOUNT: PortalNavItem[] = [{ slug: 'tai-khoan', label: 'Tài khoản' }];

export const PORTAL_INFO: Record<Portal, PortalInfo> = {
  admin: {
    path: '/admin',
    name: 'Quản trị hệ thống',
    roles: ['ADMIN'],
    nav: [
      // Bước 28: chỉ việc hệ thống và dữ liệu học vụ gốc (phân công, thời khoá biểu là của BGH). Slug giam-sat, giam-sat-ai
      // giữ nguyên vì tin Telegram và cảnh báo cũ dẫn tới đó. Bước 56: tách "Hệ thống" thành Giám sát + Cấu hình;
      // giam-sat-ai là trang GIÁM SÁT trợ lý (khác khung chat "Trợ lý AI" ở cổng khác).
      { slug: '', label: 'Tổng quan hệ thống' },
      { slug: 'nguoi-dung', label: 'Người dùng', permissions: ['user:manage'], group: 'Tài khoản' },
      { slug: 'nhap-danh-sach', label: 'Nhập danh sách', permissions: ['student:import'], group: 'Tài khoản' },
      { slug: 'vai-tro', label: 'Vai trò và quyền', permissions: ['user:manage'], group: 'Tài khoản' },
      { slug: 'giam-sat', label: 'Bảo mật và đăng nhập', permissions: ['system:read'], group: 'Tài khoản' },
      { slug: 'hoc-vu', label: 'Học vụ', permissions: ['academic:manage'], group: 'Dữ liệu trường' },
      { slug: 'chuyen-nam-hoc', label: 'Chuyển năm học', permissions: ['academic:manage'], group: 'Dữ liệu trường' },
      // Cùng trang giám sát với 'giam-sat' nhưng chỉ các thẻ cảnh báo, lỗi máy chủ, hàng đợi job.
      { slug: 'loi-he-thong', label: 'Lỗi và hàng đợi', permissions: ['system:read'], group: 'Giám sát' },
      { slug: 'nhat-ky', label: 'Nhật ký hoạt động', permissions: ['system:read'], group: 'Giám sát' },
      { slug: 'giam-sat-ai', label: 'Giám sát AI', permissions: ['system:read'], group: 'Giám sát' },
      { slug: 'cau-hinh', label: 'Cấu hình', permissions: ['system:read'], group: 'Cấu hình' },
      // Bước 54: kết nối Fanpage (sửa cần setting:manage; người chỉ có system:read chỉ xem).
      { slug: 'ket-noi-mang-xa-hoi', label: 'Kết nối mạng xã hội', permissions: ['system:read'], group: 'Cấu hình' },
      { slug: 'sao-luu', label: 'Sao lưu dữ liệu', permissions: ['system:read'], group: 'Cấu hình' },
      // Bước 38: tác vụ định kỳ của chính mình (đặt qua Trợ lý AI trên Telegram).
      { slug: 'tac-vu-tu-dong', label: 'Tác vụ tự động', group: 'Cấu hình' },
    ],
  },
  bgh: {
    path: '/bgh',
    name: 'Ban giám hiệu',
    roles: ['PRINCIPAL'],
    nav: [
      // Bước 56: chia nhóm theo việc của BGH – việc hằng ngày trước, việc ít làm sau; nhóm cuối là "Trợ lý AI".
      { slug: '', label: 'Tổng quan' },
      { slug: 'cong-viec', label: 'Giao việc', permissions: ['task:read:own', 'task:read:all'], group: 'Điều hành' },
      { slug: 'thong-bao', label: 'Thông báo', group: 'Điều hành' },
      { slug: 'lich', label: 'Lịch sự kiện', group: 'Điều hành' },
      { slug: 'hoc-vu', label: 'Học vụ', permissions: ['academic:manage'], group: 'Trường lớp' },
      { slug: 'phan-cong', label: 'Phân công giảng dạy', permissions: ['teaching:read'], group: 'Trường lớp' },
      { slug: 'thoi-khoa-bieu', label: 'Thời khoá biểu', permissions: ['timetable:read'], group: 'Trường lớp' },
      { slug: 'day-thay', label: 'Dạy thay', permissions: ['timetable:manage'], group: 'Trường lớp' },
      { slug: 'chuyen-nam-hoc', label: 'Kết thúc năm học', permissions: ['academic:manage'], group: 'Trường lớp' },
      { slug: 'diem', label: 'Đợt thi và điểm', permissions: ['score:read:all', 'assessment:manage'], group: 'Điểm và đánh giá' },
      { slug: 'thong-ke-diem', label: 'Xem và thống kê điểm', permissions: ['score:read:all'], group: 'Điểm và đánh giá' },
      { slug: 'khoa-so-diem', label: 'Hạn nhập và khoá sổ', permissions: ['assessment:manage'], group: 'Điểm và đánh giá' },
      { slug: 'dieu-chinh-diem', label: 'Duyệt điều chỉnh điểm', permissions: ['assessment:manage'], group: 'Điểm và đánh giá' },
      { slug: 'tong-ket', label: 'Tổng kết và xếp loại', permissions: ['score:read:all'], group: 'Điểm và đánh giá' },
      { slug: 'phieu-lien-lac', label: 'Phiếu liên lạc', permissions: ['score:read:all'], group: 'Điểm và đánh giá' },
      { slug: 'bai-viet', label: 'Bài viết và duyệt bài', permissions: ['post:create'], group: 'Truyền thông' },
      { slug: 'mang-xa-hoi', label: 'Mạng xã hội', permissions: ['social:publish'], group: 'Truyền thông' },
      { slug: 'lich-noi-dung', label: 'Lịch nội dung', permissions: ['social:publish'], group: 'Truyền thông' },
      { slug: 'thu-vien-so', label: 'Thư viện số', permissions: ['library:manage'], group: 'Học liệu' },
      { slug: 'de-xuat-thu-vien', label: 'Đề xuất từ trợ lý', permissions: ['library:manage'], group: 'Học liệu' },
      { slug: 'nguon-tai-lieu', label: 'Nguồn tài liệu', permissions: ['library:manage'], group: 'Học liệu' },
      { slug: 'trac-nghiem', label: 'Trắc nghiệm ôn tập', permissions: ['quiz:manage'], group: 'Học liệu' },
      { slug: 'tro-ly-ai', label: 'Trợ lý AI', group: 'Trợ lý AI' },
      { slug: 'tac-vu-tu-dong', label: 'Tác vụ tự động', group: 'Trợ lý AI' },
    ],
  },
  'bien-tap': {
    path: '/bien-tap',
    name: 'Biên tập viên',
    roles: ['EDITOR'],
    nav: [
      { slug: '', label: 'Tổng quan' },
      { slug: 'bai-viet', label: 'Bài viết', permissions: ['post:create'], group: 'Nội dung website' },
      { slug: 'chuyen-muc', label: 'Chuyên mục', permissions: ['post:approve'], group: 'Nội dung website' },
      { slug: 'lich', label: 'Lịch sự kiện', group: 'Nội dung website' },
      { slug: 'lien-he', label: 'Liên hệ', permissions: ['post:approve'], group: 'Nội dung website' },
      { slug: 'mang-xa-hoi', label: 'Mạng xã hội', permissions: ['social:publish'], group: 'Mạng xã hội' },
      { slug: 'lich-noi-dung', label: 'Lịch nội dung', permissions: ['social:publish'], group: 'Mạng xã hội' },
      { slug: 'tro-ly-ai', label: 'Trợ lý AI', group: 'Trợ lý AI' },
      { slug: 'tac-vu-tu-dong', label: 'Tác vụ tự động', group: 'Trợ lý AI' },
    ],
  },
  'thu-thu': {
    path: '/thu-thu',
    name: 'Thủ thư',
    roles: ['LIBRARIAN'],
    nav: [
      { slug: '', label: 'Tổng quan' },
      { slug: 'duyet-tai-lieu', label: 'Hàng chờ duyệt', permissions: ['library:manage'], group: 'Kho tài liệu' },
      { slug: 'kho-tai-lieu', label: 'Kho tài liệu', permissions: ['library:manage'], group: 'Kho tài liệu' },
      { slug: 'danh-muc-thu-vien', label: 'Danh mục', permissions: ['library:manage'], group: 'Kho tài liệu' },
      { slug: 'tai-lieu-cua-toi', label: 'Tài liệu tôi gửi', permissions: ['library:submit'], group: 'Kho tài liệu' },
      { slug: 'de-xuat-thu-vien', label: 'Đề xuất từ trợ lý', permissions: ['library:manage'], group: 'Trợ lý tìm tài liệu' },
      { slug: 'nguon-tai-lieu', label: 'Nguồn tài liệu', permissions: ['library:manage'], group: 'Trợ lý tìm tài liệu' },
      { slug: 'trac-nghiem', label: 'Trắc nghiệm ôn tập', permissions: ['quiz:manage'], group: 'Ôn tập' },
      { slug: 'tac-vu-tu-dong', label: 'Tác vụ tự động', group: 'Trợ lý AI' },
    ],
  },
  'giao-vien': {
    path: '/giao-vien',
    name: 'Giáo viên',
    roles: ['TEACHER'],
    nav: [
      // Bước 31 (người dùng chọn phương án A): ba mục dễ nhầm được đặt lại tên và tách rõ; route giữ nguyên.
      // "Phân công của tôi" = lớp–môn được dạy; "Sổ điểm" = điểm lớp mình dạy; "Lớp chủ nhiệm" = danh sách + bảng điểm lớp CN.
      { slug: '', label: 'Tổng quan' },
      { slug: 'thoi-khoa-bieu', label: 'Thời khoá biểu', group: 'Giảng dạy' },
      { slug: 'lop-toi-day', label: 'Phân công của tôi', group: 'Giảng dạy' },
      { slug: 'nhap-diem', label: 'Nhập điểm', permissions: ['score:enter'], group: 'Giảng dạy' },
      { slug: 'so-diem', label: 'Sổ điểm', permissions: ['score:enter'], group: 'Giảng dạy' },
      { slug: 'lop-chu-nhiem', label: 'Lớp chủ nhiệm', group: 'Chủ nhiệm', homeroomOnly: true },
      { slug: 'phieu-lien-lac', label: 'Phiếu liên lạc', permissions: ['score:enter'], group: 'Chủ nhiệm', homeroomOnly: true },
      { slug: 'thong-bao', label: 'Thông báo', group: 'Trao đổi' },
      { slug: 'bai-viet', label: 'Bài viết của tôi', permissions: ['post:create'], group: 'Trao đổi' },
      { slug: 'cong-viec', label: 'Việc của tôi', permissions: ['task:read:own', 'task:read:all'], group: 'Trao đổi' },
      { slug: 'tai-lieu-cua-toi', label: 'Tài liệu tôi gửi', permissions: ['library:submit'], group: 'Học liệu' },
      { slug: 'trac-nghiem', label: 'Trắc nghiệm ôn tập', permissions: ['quiz:create', 'quiz:manage'], group: 'Học liệu' },
      { slug: 'tu-sach', label: 'Tủ sách của tôi', group: 'Học liệu' },
      { slug: 'tro-ly-ai', label: 'Trợ lý AI', group: 'Trợ lý AI' },
      { slug: 'tac-vu-tu-dong', label: 'Tác vụ tự động', group: 'Trợ lý AI' },
    ],
  },
  'hoc-sinh': {
    path: '/hoc-sinh',
    name: 'Học sinh',
    roles: ['STUDENT'],
    nav: [
      { slug: '', label: 'Trang của em' },
      { slug: 'thoi-khoa-bieu', label: 'Thời khoá biểu', group: 'Học tập' },
      { slug: 'diem', label: 'Điểm của em', group: 'Học tập' },
      { slug: 'phieu-lien-lac', label: 'Phiếu liên lạc', group: 'Học tập' },
      { slug: 'trac-nghiem', label: 'Trắc nghiệm ôn tập', group: 'Ôn luyện' },
      { slug: 'hoi-bai', label: 'Hỏi bài', studyOnly: true, group: 'Ôn luyện' },
      { slug: 'tu-sach', label: 'Tủ sách của em', group: 'Ôn luyện' },
      { slug: 'thong-bao', label: 'Thông báo', group: 'Tin trường' },
      { slug: 'lich', label: 'Lịch', group: 'Tin trường' },
      { slug: 'ho-so', label: 'Hồ sơ', group: 'Của em' },
    ],
  },
};

// Trang tài khoản và đổi mật khẩu có ở mọi cổng (không cần khai báo trong nav của từng cổng).
export const PORTAL_COMMON_SLUGS = ['tai-khoan', 'doi-mat-khau'] as const;

// Học sinh đã nghỉ học/chuyển trường mà tài khoản chưa khoá (bước 33): cổng học sinh chỉ còn trang chủ (thông báo trạng
// thái), Điểm, Hồ sơ (chỉ đọc) và đổi mật khẩu. Chỉ là ẩn giao diện; API tự không trả dữ liệu lớp cho em (activeEnrollmentWhere).
export const STUDENT_LEFT_SLUGS = ['', 'diem', 'phieu-lien-lac', 'ho-so', 'doi-mat-khau'] as const;

export function studentLeftAllows(pathname: string): boolean {
  const section = sectionOfPath(pathname);
  return portalOfPath(pathname) === 'hoc-sinh' && (STUDENT_LEFT_SLUGS as readonly string[]).includes(section);
}
export const PORTAL_ACCOUNT_NAV: readonly PortalNavItem[] = ACCOUNT;

export const isPortal = (value: string): value is Portal => (PORTALS as readonly string[]).includes(value);

// Cổng mà các vai trò này được vào, theo thứ tự ưu tiên (ADMIN → PRINCIPAL → EDITOR → LIBRARIAN → TEACHER → STUDENT).
export function portalsFor(roles: readonly Role[]): Portal[] {
  return PORTALS.filter((p) => PORTAL_INFO[p].roles.some((r) => roles.includes(r)));
}

export const primaryPortal = (roles: readonly Role[]): Portal | null => portalsFor(roles)[0] ?? null;

export const canEnterPortal = (roles: readonly Role[], portal: Portal): boolean => portalsFor(roles).includes(portal);

// Cổng chứa đường dẫn: '/bgh/bai-viet/3' → 'bgh'; không thuộc cổng nào → null.
export function portalOfPath(pathname: string): Portal | null {
  const first = pathname.split('/')[1] ?? '';
  return isPortal(first) ? first : null;
}

// Các mục (slug đầu tiên sau cổng) mà cổng có: từ menu và các trang chung. Dùng để chuyển hướng đường dẫn cũ.
export function portalSections(portal: Portal): string[] {
  return [...PORTAL_INFO[portal].nav.map((n) => n.slug), ...PORTAL_COMMON_SLUGS].filter(Boolean);
}

// Slug đầu tiên sau cổng: '/bgh/bai-viet/3' → 'bai-viet'; '/bgh' → ''.
export const sectionOfPath = (pathname: string): string => pathname.split('/')[2] ?? '';

// Đường dẫn cổng mà người có các vai trò này nên dùng thay cho `pathname` (thuộc cổng khác hoặc đường dẫn cũ trong /admin).
// Cổng của đường dẫn cho phép thì trả null (không cần chuyển). Không có cổng nào của người đó chứa mục này thì về trang chủ cổng chính.
export function portalRedirect(roles: readonly Role[], pathname: string): string | null {
  const portal = portalOfPath(pathname);
  if (!portal) return null;
  const mine = portalsFor(roles);
  const primary = mine[0];
  if (!primary) return '/';
  const section = sectionOfPath(pathname);
  const rest = pathname.split('/').slice(2).join('/');
  const inPortal = mine.includes(portal);

  if (inPortal && (section === '' || portalSections(portal).includes(section))) return null;

  // Đường dẫn cũ hoặc sai cổng: tìm cổng của người này có mục đó.
  const target = section ? mine.find((p) => portalSections(p).includes(section)) : undefined;
  if (target) return `${PORTAL_INFO[target].path}/${rest}`;
  // Mục có ở một cổng nào đó nhưng không phải cổng của người này (vd. liên kết cũ tới trang quản trị): về trang chủ cổng chính.
  // Mục không tồn tại ở đâu cả, trong cổng của mình: để trang 404 riêng của cổng xử lý.
  const knownAnywhere = PORTALS.some((p) => portalSections(p).includes(section));
  if (inPortal && !knownAnywhere) return null;
  return PORTAL_INFO[primary].path;
}
