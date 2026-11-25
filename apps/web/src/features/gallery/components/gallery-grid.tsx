import { getGallery } from "../api/get-gallery";
import { EmptyState } from "@/shared/ui";
import { PhotoGallery } from "./photo-gallery";

// F06 – thư viện ảnh: ảnh của các bài đã đăng; bước 49: bấm ảnh để xem lớn (← → Esc), video vẫn mở bài. Đọc dữ liệu có cache nên đặt trong <Suspense>.
// Ảnh lỗi (tệp không còn trên kho) hiện ảnh thay thế ô li, không hiện biểu tượng ảnh vỡ.
export async function GalleryGrid() {
  const items = await getGallery();

  if (items === null) {
    return <p className="text-sm text-muted">Không tải được thư viện ảnh lúc này, vui lòng thử lại sau.</p>;
  }
  if (items.length === 0) return <EmptyState title="Chưa có ảnh hay video">Ảnh trong các bài đã đăng sẽ hiện ở đây.</EmptyState>;

  return <PhotoGallery items={items} />;
}
