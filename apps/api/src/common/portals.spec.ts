import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  canEnterPortal,
  PORTAL_COMMON_SLUGS,
  PORTAL_INFO,
  PORTALS,
  portalOfPath,
  portalRedirect,
  portalSections,
  portalsFor,
  primaryPortal,
  ROLE_PERMISSIONS,
  sectionOfPath,
  STUDENT_LEFT_SLUGS,
  studentLeftAllows,
  type Role,
} from '@pvh/shared';

describe('cổng theo vai trò (@pvh/shared)', () => {
  it('cổng chính theo thứ tự ưu tiên ADMIN → PRINCIPAL → EDITOR → TEACHER → STUDENT', () => {
    expect(primaryPortal(['STUDENT'])).toBe('hoc-sinh');
    expect(primaryPortal(['TEACHER', 'STUDENT'])).toBe('giao-vien');
    expect(primaryPortal(['EDITOR', 'TEACHER'])).toBe('bien-tap');
    expect(primaryPortal(['TEACHER', 'PRINCIPAL', 'EDITOR'])).toBe('bgh');
    expect(primaryPortal(['EDITOR', 'ADMIN'])).toBe('admin');
    expect(primaryPortal([])).toBeNull();
  });

  it('mỗi vai trò đúng một cổng; người nhiều vai trò vào được nhiều cổng, cổng không có quyền thì không', () => {
    expect(portalsFor(['PRINCIPAL', 'TEACHER'])).toEqual(['bgh', 'giao-vien']);
    expect(canEnterPortal(['STUDENT'], 'admin')).toBe(false);
    expect(canEnterPortal(['STUDENT'], 'giao-vien')).toBe(false);
    expect(canEnterPortal(['TEACHER'], 'giao-vien')).toBe(true);
    for (const p of PORTALS) expect(PORTAL_INFO[p].path).toBe(`/${p}`);
  });

  it('nhận diện cổng và mục từ đường dẫn', () => {
    expect(portalOfPath('/bgh/bai-viet/3')).toBe('bgh');
    expect(portalOfPath('/tin-tuc/abc')).toBeNull();
    expect(portalOfPath('/')).toBeNull();
    expect(sectionOfPath('/bgh/bai-viet/3')).toBe('bai-viet');
    expect(sectionOfPath('/bgh')).toBe('');
  });

  describe('portalRedirect', () => {
    const go = (roles: Role[], path: string) => portalRedirect(roles, path);

    it('học sinh không vào được cổng nhân sự: về cổng của mình, kể cả với đường dẫn cũ', () => {
      expect(go(['STUDENT'], '/admin')).toBe('/hoc-sinh');
      expect(go(['STUDENT'], '/admin/nguoi-dung')).toBe('/hoc-sinh');
      expect(go(['STUDENT'], '/bgh/bai-viet')).toBe('/hoc-sinh');
      expect(go(['STUDENT'], '/giao-vien/cong-viec')).toBe('/hoc-sinh');
      expect(go(['STUDENT'], '/hoc-sinh')).toBeNull();
      expect(go(['STUDENT'], '/hoc-sinh/doi-mat-khau')).toBeNull();
    });

    it('đường dẫn cũ trong /admin chuyển sang cổng đúng của người dùng, giữ phần còn lại', () => {
      expect(go(['PRINCIPAL'], '/admin/bai-viet/12')).toBe('/bgh/bai-viet/12');
      expect(go(['PRINCIPAL'], '/admin/hoc-vu')).toBe('/bgh/hoc-vu');
      expect(go(['EDITOR'], '/admin/chuyen-muc')).toBe('/bien-tap/chuyen-muc');
      expect(go(['EDITOR'], '/admin/bai-viet/moi')).toBe('/bien-tap/bai-viet/moi');
      expect(go(['TEACHER'], '/admin/cong-viec')).toBe('/giao-vien/cong-viec');
      expect(go(['TEACHER'], '/admin/tai-khoan')).toBe('/giao-vien/tai-khoan');
    });

    it('mục không thuộc cổng nào của người đó thì về trang chủ cổng chính (không lộ 403)', () => {
      expect(go(['ADMIN'], '/admin/bai-viet')).toBe('/admin');
      expect(go(['PRINCIPAL'], '/bgh/nguoi-dung')).toBe('/bgh');
      expect(go(['TEACHER'], '/bien-tap/chuyen-muc')).toBe('/giao-vien');
    });

    it('đúng cổng thì không chuyển; mục lạ trong cổng của mình để trang 404 của cổng xử lý', () => {
      expect(go(['PRINCIPAL'], '/bgh')).toBeNull();
      expect(go(['PRINCIPAL'], '/bgh/bai-viet/3')).toBeNull();
      expect(go(['TEACHER'], '/giao-vien/khong-co')).toBeNull();
      expect(go(['ADMIN'], '/admin/nhap-danh-sach')).toBeNull();
    });

    it('nhiều vai trò: dùng cổng của mình có mục đó, theo thứ tự ưu tiên', () => {
      expect(go(['PRINCIPAL', 'EDITOR'], '/admin/bai-viet')).toBe('/bgh/bai-viet');
      expect(go(['PRINCIPAL', 'EDITOR'], '/bien-tap/bai-viet')).toBeNull();
      expect(go(['PRINCIPAL', 'EDITOR'], '/bien-tap/hoc-vu')).toBe('/bgh/hoc-vu');
      expect(go(['PRINCIPAL', 'EDITOR'], '/bgh/chuyen-muc')).toBe('/bien-tap/chuyen-muc');
    });

    it('thủ thư vào cổng /thu-thu; vào cổng khác thì về /thu-thu (bước 21)', () => {
      expect(primaryPortal(['LIBRARIAN'])).toBe('thu-thu');
      expect(go(['LIBRARIAN'], '/thu-thu/duyet-tai-lieu')).toBeNull();
      expect(go(['LIBRARIAN'], '/bgh/thu-vien-so')).toBe('/thu-thu');
      expect(go(['LIBRARIAN'], '/giao-vien/tai-lieu-cua-toi')).toBe('/thu-thu/tai-lieu-cua-toi');
      expect(go(['TEACHER'], '/thu-thu/duyet-tai-lieu')).toBe('/giao-vien');
      expect(go(['STUDENT'], '/thu-thu')).toBe('/hoc-sinh');
    });

    it('trang nghiệp vụ đã bỏ khỏi cổng admin (bước 28) về trang chủ cổng, BGH vẫn vào được trang của mình', () => {
      expect(go(['ADMIN'], '/admin/phan-cong')).toBe('/admin');
      expect(go(['ADMIN'], '/admin/thoi-khoa-bieu')).toBe('/admin');
      expect(go(['ADMIN'], '/admin/hoc-vu')).toBeNull();
      expect(go(['ADMIN'], '/admin/loi-he-thong')).toBeNull();
      expect(go(['PRINCIPAL'], '/admin/phan-cong')).toBe('/bgh/phan-cong');
      expect(go(['PRINCIPAL'], '/admin/thoi-khoa-bieu')).toBe('/bgh/thoi-khoa-bieu');
    });

    it('đường dẫn ngoài các cổng không bị đụng tới; không có vai trò nào thì về trang chủ', () => {
      expect(go(['TEACHER'], '/tin-tuc')).toBeNull();
      expect(go([], '/bgh')).toBe('/');
    });
  });

  // Bước 56: menu mọi cổng chia nhóm theo việc của từng vai trò (thứ tự [nhóm, nhãn] đầy đủ, nhóm liền khối).
  const EXPECTED_MENUS: Record<string, [string, string][]> = {
    admin: [
      ['', 'Tổng quan hệ thống'],
      ['Tài khoản', 'Người dùng'],
      ['Tài khoản', 'Nhập danh sách'],
      ['Tài khoản', 'Vai trò và quyền'],
      ['Tài khoản', 'Bảo mật và đăng nhập'],
      ['Dữ liệu trường', 'Học vụ'],
      ['Dữ liệu trường', 'Chuyển năm học'], // bước 35: chỉ xem trạng thái, việc chuyển do BGH
      ['Giám sát', 'Lỗi và hàng đợi'],
      ['Giám sát', 'Nhật ký hoạt động'],
      ['Giám sát', 'Giám sát AI'],
      ['Cấu hình', 'Cấu hình'],
      ['Cấu hình', 'Kết nối mạng xã hội'],
      ['Cấu hình', 'Sao lưu dữ liệu'],
      ['Cấu hình', 'Tác vụ tự động'], // bước 38: tác vụ định kỳ của chính mình
    ],
    bgh: [
      ['', 'Tổng quan'],
      ['Điều hành', 'Giao việc'],
      ['Điều hành', 'Thông báo'],
      ['Điều hành', 'Lịch sự kiện'],
      ['Trường lớp', 'Học vụ'],
      ['Trường lớp', 'Phân công giảng dạy'],
      ['Trường lớp', 'Thời khoá biểu'],
      ['Trường lớp', 'Dạy thay'],
      ['Trường lớp', 'Kết thúc năm học'],
      ['Điểm và đánh giá', 'Đợt thi và điểm'],
      ['Điểm và đánh giá', 'Xem và thống kê điểm'],
      ['Điểm và đánh giá', 'Hạn nhập và khoá sổ'],
      ['Điểm và đánh giá', 'Duyệt điều chỉnh điểm'],
      ['Điểm và đánh giá', 'Tổng kết và xếp loại'],
      ['Điểm và đánh giá', 'Phiếu liên lạc'],
      ['Truyền thông', 'Bài viết và duyệt bài'],
      ['Truyền thông', 'Mạng xã hội'],
      ['Truyền thông', 'Lịch nội dung'],
      ['Học liệu', 'Thư viện số'],
      ['Học liệu', 'Đề xuất từ trợ lý'],
      ['Học liệu', 'Nguồn tài liệu'],
      ['Học liệu', 'Trắc nghiệm ôn tập'],
      ['Trợ lý AI', 'Trợ lý AI'],
      ['Trợ lý AI', 'Tác vụ tự động'],
    ],
    'bien-tap': [
      ['', 'Tổng quan'],
      ['Nội dung website', 'Bài viết'],
      ['Nội dung website', 'Chuyên mục'],
      ['Nội dung website', 'Lịch sự kiện'],
      ['Nội dung website', 'Liên hệ'],
      ['Mạng xã hội', 'Mạng xã hội'],
      ['Mạng xã hội', 'Lịch nội dung'],
      ['Trợ lý AI', 'Trợ lý AI'],
      ['Trợ lý AI', 'Tác vụ tự động'],
    ],
    'thu-thu': [
      ['', 'Tổng quan'],
      ['Kho tài liệu', 'Hàng chờ duyệt'],
      ['Kho tài liệu', 'Kho tài liệu'],
      ['Kho tài liệu', 'Danh mục'],
      ['Kho tài liệu', 'Tài liệu tôi gửi'],
      ['Trợ lý tìm tài liệu', 'Đề xuất từ trợ lý'],
      ['Trợ lý tìm tài liệu', 'Nguồn tài liệu'],
      ['Ôn tập', 'Trắc nghiệm ôn tập'],
      ['Trợ lý AI', 'Tác vụ tự động'],
    ],
    'giao-vien': [
      ['', 'Tổng quan'],
      ['Giảng dạy', 'Thời khoá biểu'],
      ['Giảng dạy', 'Phân công của tôi'],
      ['Giảng dạy', 'Nhập điểm'],
      ['Giảng dạy', 'Sổ điểm'],
      ['Chủ nhiệm', 'Lớp chủ nhiệm'],
      ['Chủ nhiệm', 'Phiếu liên lạc'],
      ['Trao đổi', 'Thông báo'],
      ['Trao đổi', 'Bài viết của tôi'],
      ['Trao đổi', 'Việc của tôi'],
      ['Học liệu', 'Tài liệu tôi gửi'],
      ['Học liệu', 'Trắc nghiệm ôn tập'],
      ['Học liệu', 'Tủ sách của tôi'],
      ['Trợ lý AI', 'Trợ lý AI'],
      ['Trợ lý AI', 'Tác vụ tự động'],
    ],
    'hoc-sinh': [
      ['', 'Trang của em'],
      ['Học tập', 'Thời khoá biểu'],
      ['Học tập', 'Điểm của em'],
      ['Học tập', 'Phiếu liên lạc'],
      ['Ôn luyện', 'Trắc nghiệm ôn tập'],
      ['Ôn luyện', 'Hỏi bài'],
      ['Ôn luyện', 'Tủ sách của em'],
      ['Tin trường', 'Thông báo'],
      ['Tin trường', 'Lịch'],
      ['Của em', 'Hồ sơ'],
    ],
  };

  it.each(PORTALS)('menu cổng %s chia nhóm đúng bảng, mỗi nhóm liền một khối, mục đầu không nhóm (bước 56)', (portal) => {
    const nav = PORTAL_INFO[portal].nav;
    expect(nav.map((n) => [n.group ?? '', n.label])).toEqual(EXPECTED_MENUS[portal]);
    // Menu hiện tiêu đề khi nhóm đổi: nhóm lặp lại sẽ bị hiện hai lần.
    const groups = nav.map((n) => n.group).filter((g, i, all) => g !== all[i - 1]);
    expect(new Set(groups).size).toBe(groups.length);
    expect(nav[0]).toMatchObject({ slug: '' });
    expect(nav[0]!.group).toBeUndefined();
    expect(nav.slice(1).every((n) => !!n.group)).toBe(true);
    // Nhóm cuối "Trợ lý AI" ở cổng nhân sự có khung chat; Quản trị không có khung chat (bảng của bước 56 kết thúc ở "Cấu hình").
    if (portal !== 'hoc-sinh' && portal !== 'admin') expect(nav.at(-1)!.group).toBe('Trợ lý AI');
  });

  it('menu admin chỉ có việc hệ thống, mọi mục hiện với quyền ADMIN; trang giam-sat-ai tên "Giám sát AI" (bước 28, 56)', () => {
    const nav = PORTAL_INFO.admin.nav;
    expect(nav.some((n) => n.slug === 'phan-cong' || n.slug === 'thoi-khoa-bieu')).toBe(false);
    for (const item of nav) {
      expect(!item.permissions || item.permissions.some((p) => ROLE_PERMISSIONS.ADMIN.includes(p)), item.slug).toBe(true);
    }
    expect(nav.find((n) => n.slug === 'giam-sat-ai')?.label).toBe('Giám sát AI');
  });

  it('menu giáo viên (bước 31): tên rõ, chia nhóm liền khối, "Lớp chủ nhiệm" chỉ hiện với giáo viên chủ nhiệm', () => {
    const nav = PORTAL_INFO['giao-vien'].nav;
    const label = (slug: string) => nav.find((n) => n.slug === slug)?.label;
    // Ba mục dễ nhầm trước đây: giữ nguyên route, đặt lại tên.
    expect(label('lop-toi-day')).toBe('Phân công của tôi');
    expect(label('so-diem')).toBe('Sổ điểm');
    expect(label('lop-chu-nhiem')).toBe('Lớp chủ nhiệm');
    // Bước 53: thêm "Phiếu liên lạc" trong nhóm Chủ nhiệm, cũng chỉ hiện với giáo viên chủ nhiệm.
    expect(nav.filter((n) => n.homeroomOnly).map((n) => n.slug)).toEqual(['lop-chu-nhiem', 'phieu-lien-lac']);
    expect(nav.filter((n) => n.homeroomOnly).every((n) => n.group === 'Chủ nhiệm')).toBe(true);
    const groups = nav.map((n) => n.group).filter((g, i, all) => g !== all[i - 1]);
    expect(new Set(groups).size).toBe(groups.length);
    expect(nav[0]).toMatchObject({ slug: '', label: 'Tổng quan' });
  });

  it('học sinh đã nghỉ học chỉ còn trang chủ, Điểm, Hồ sơ, đổi mật khẩu; mọi mục đó đều có trong cổng học sinh (bước 33)', () => {
    for (const path of ['/hoc-sinh', '/hoc-sinh/diem', '/hoc-sinh/phieu-lien-lac', '/hoc-sinh/ho-so', '/hoc-sinh/doi-mat-khau']) expect(studentLeftAllows(path), path).toBe(true);
    for (const path of ['/hoc-sinh/thong-bao', '/hoc-sinh/trac-nghiem', '/hoc-sinh/thoi-khoa-bieu', '/hoc-sinh/tu-sach', '/giao-vien/diem']) {
      expect(studentLeftAllows(path), path).toBe(false);
    }
    const sections = portalSections('hoc-sinh');
    for (const slug of STUDENT_LEFT_SLUGS.filter(Boolean)) expect(sections).toContain(slug);
  });

  it('mọi mục trong menu và trang chung đều có trang tương ứng trong apps/web/src/app (không menu trỏ vào 404)', () => {
    const app = resolve(process.cwd(), '../web/src/app');
    for (const portal of PORTALS) {
      expect(existsSync(resolve(app, portal, 'page.tsx')), `${portal}/page.tsx`).toBe(true);
      expect(existsSync(resolve(app, portal, 'layout.tsx')), `${portal}/layout.tsx`).toBe(true);
      expect(existsSync(resolve(app, portal, 'not-found.tsx')), `${portal}/not-found.tsx`).toBe(true);
      for (const slug of PORTAL_INFO[portal].nav.map((n) => n.slug).filter(Boolean)) {
        expect(existsSync(resolve(app, portal, slug, 'page.tsx')), `${portal}/${slug}`).toBe(true);
      }
    }
    // Trang chung: học sinh chỉ có đổi mật khẩu (chưa có Telegram cho học sinh).
    for (const portal of PORTALS.filter((p) => p !== 'hoc-sinh')) {
      for (const slug of PORTAL_COMMON_SLUGS) expect(existsSync(resolve(app, portal, slug, 'page.tsx')), `${portal}/${slug}`).toBe(true);
    }
    expect(existsSync(resolve(app, 'hoc-sinh', 'doi-mat-khau', 'page.tsx'))).toBe(true);
    expect(portalSections('bgh')).toContain('bai-viet');
    // Trang đã bỏ khỏi menu thì thư mục trang cũng đã xoá (bước 28).
    expect(existsSync(resolve(app, 'admin', 'phan-cong'))).toBe(false);
    expect(existsSync(resolve(app, 'admin', 'thoi-khoa-bieu'))).toBe(false);
  });
});
