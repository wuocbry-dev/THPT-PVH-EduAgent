import { PORTAL_INFO, portalSections, portalsFor, type Role } from '@pvh/shared';

// Trang soạn/duyệt bài nằm ở cổng có mục bài viết của người dùng (BGH: /bgh, biên tập viên: /bien-tap, giáo viên:
// /giao-vien). Người chỉ có cổng quản trị (ADMIN) không có trang bài viết: proxy của web đưa về trang chủ cổng của họ.
// Liên kết chỉ để mở trang; quyền xem vẫn do API kiểm tra lại.
export function postManageUrl(webOrigin: string, postId: string, roles: readonly Role[] = []): string {
  const portal = portalsFor(roles).find((p) => portalSections(p).includes('bai-viet'));
  const base = PORTAL_INFO[portal ?? 'admin'].path;
  return `${webOrigin.replace(/\/+$/, '')}${base}/bai-viet/${postId}`;
}
