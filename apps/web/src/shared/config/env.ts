const DEFAULT_API = "http://localhost:4000/api";
const publicApi = process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_API;

export const env = {
  // Địa chỉ API mà TRÌNH DUYỆT gọi. Có thể là đường dẫn tương đối "/api": khi đó Next chuyển tiếp sang API
  // (rewrites trong next.config.ts), web và API cùng một nguồn nên chỉ cần mở một cổng ra ngoài (tunnel, máy khác).
  apiUrl: publicApi,
  // Địa chỉ API mà MÁY CHỦ Next gọi (Server Component, proxy, hàm `use cache`): luôn là địa chỉ tuyệt đối trong máy.
  serverApiUrl: process.env.API_INTERNAL_URL ?? (/^https?:\/\//i.test(publicApi) ? publicApi : DEFAULT_API),
  // Địa chỉ công khai của website (metadataBase, sitemap, Open Graph).
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  // Hiện ô chọn vai trò ở trang Trợ lý AI; chỉ có tác dụng khi API chạy dev với DEV_AUTH=true.
  devAuth: process.env.NEXT_PUBLIC_DEV_AUTH === "true",
};

// Gốc API theo nơi chạy: máy chủ Next dùng địa chỉ trong máy, trình duyệt dùng địa chỉ công khai (có thể tương đối).
export const apiBase = (): string => (typeof window === "undefined" ? env.serverApiUrl : env.apiUrl);
