import type { NextConfig } from "next";

// Header bảo mật cho mọi trang. Chưa đặt CSP đầy đủ (script/style): với cacheComponents trang được dựng sẵn nên
// không dùng được nonce theo từng request; chỉ đặt frame-ancestors để chống nhúng trang vào iframe (clickjacking).
// frame-src: trang chỉ nhúng được video YouTube qua youtube-nocookie.com (khối YouTube của bài viết, bước 30) và bản đồ
// Google ở trang Liên hệ (đúng đường dẫn /maps, không mở cả domain google.com).
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; frame-src https://www.youtube-nocookie.com https://www.google.com/maps" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
    : []),
];

// Log khi chạy `next dev` (chỉ ảnh hưởng dev, theo docs/app/api-reference/config/next-config-js/logging.md):
// Next chỉ cho bỏ qua request theo đường dẫn hoặc tắt hẳn (không lọc theo mã/độ chậm). Bỏ tài nguyên tĩnh và đường nội bộ;
// WEB_LOG_REQUESTS=false tắt hẳn dòng request của trang. Lỗi biên dịch/render phía máy chủ luôn hiện.
// Log console của trình duyệt mặc định KHÔNG chuyển về terminal (tiện ích trình duyệt chèn thuộc tính làm mỗi lần tải trang
// in nhiều khối cảnh báo hydration); xem ở DevTools, hoặc đặt WEB_LOG_BROWSER=error|warn|all để chuyển về terminal.
const browserLog = process.env.WEB_LOG_BROWSER;
const logging: NextConfig["logging"] = {
  incomingRequests:
    process.env.WEB_LOG_REQUESTS === "false"
      ? false
      : {
          ignore: [
            /^\/_next\//,
            /^\/__nextjs/,
            /^\/\.well-known\//,
            /^\/favicon\.ico/,
            /^\/(robots\.txt|sitemap\.xml)$/,
            // Bước 43: link xác minh/huỷ nhận email mang token trên URL → không bao giờ in ra log.
            /^\/(xac-minh-email|huy-nhan-email)(\?|\/|$)/,
            /^\/api\/public\/email\//,
          ],
        },
  browserToTerminal: browserLog === "error" || browserLog === "warn" ? browserLog : browserLog === "all" ? true : false,
};

// Chạy qua một cổng duy nhất (dev tunnel, máy khác trong mạng): NEXT_PUBLIC_API_URL là đường dẫn tương đối (vd. "/api")
// thì Next chuyển tiếp mọi request "/api/*" của trình duyệt sang API trong máy (API_INTERNAL_URL). Web và API cùng một
// nguồn nên cookie đăng nhập là cookie của chính trang. Rewrite kiểu afterFiles: route của chính web (/api/revalidate)
// vẫn được ưu tiên (docs/app/api-reference/config/next-config-js/rewrites.md).
const publicApi = process.env.NEXT_PUBLIC_API_URL ?? "";
const internalApi = (process.env.API_INTERNAL_URL ?? "http://localhost:4000/api").replace(/\/+$/, "");
const apiPrefix = publicApi.startsWith("/") ? publicApi.replace(/\/+$/, "") : null;

// `next dev` chặn request tài nguyên dev từ tên miền lạ (allowedDevOrigins.md): cho phép tunnel của VS Code
// (*.devtunnels.ms) và các tên miền thêm ở DEV_ALLOWED_ORIGINS (phân cách bằng dấu phẩy, chỉ hostname).
const allowedDevOrigins = [
  "**.devtunnels.ms",
  ...(process.env.DEV_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean),
];

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Rewrite /api/* ở trên mặc định cắt kết nối sau 30 giây không có dữ liệu (proxyTimeout của Next). Các lệnh AI không chạy
  // luồng (viết chữ mạng xã hội, nháp trắc nghiệm) có thể lâu hơn, nhất là khi SDK thử lại → trình duyệt chỉ thấy lỗi mạng
  // thay vì câu lỗi tiếng Việt của API. Luồng SSE đã có ": ping" mỗi 15 giây nên không bị ảnh hưởng.
  // Next chỉ chuyển tiếp tối đa 10 MB nội dung mỗi request; tệp lớn hơn tải lên qua /api (bản Docker) bị cắt và treo.
  // Đặt cao hơn tệp lớn nhất được nhận (video 100 MB); giới hạn thật do API kiểm tra.
  experimental: { proxyTimeout: 120_000, proxyClientMaxBodySize: "110mb" },
  allowedDevOrigins,
  logging,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    return apiPrefix ? [{ source: `${apiPrefix}/:path*`, destination: `${internalApi}/:path*` }] : [];
  },
};

export default nextConfig;
