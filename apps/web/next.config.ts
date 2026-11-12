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

// Log khi chạy `next dev` (chỉ ảnh hưởng dev, theo docs/01-app/03-api-reference/05-config/01-next-config-js/logging.md):
// Next chỉ cho bỏ qua request theo đường dẫn hoặc tắt hẳn (không lọc theo mã/độ chậm). Bỏ tài nguyên tĩnh và đường nội bộ;
// WEB_LOG_REQUESTS=false tắt hẳn dòng request của trang. Lỗi biên dịch/render phía máy chủ luôn hiện.
// Log console của trình duyệt mặc định KHÔNG chuyển về terminal (tiện ích trình duyệt chèn thuộc tính làm mỗi lần tải trang
// in nhiều khối cảnh báo hydration); xem ở DevTools, hoặc đặt WEB_LOG_BROWSER=error|warn|all để chuyển về terminal.
const browserLog = process.env.WEB_LOG_BROWSER;
const logging: NextConfig["logging"] = {
  incomingRequests:
    process.env.WEB_LOG_REQUESTS === "false"
      ? false
      : { ignore: [/^\/_next\//, /^\/__nextjs/, /^\/\.well-known\//, /^\/favicon\.ico/, /^\/(robots\.txt|sitemap\.xml)$/] },
  browserToTerminal: browserLog === "error" || browserLog === "warn" ? browserLog : browserLog === "all" ? true : false,
};

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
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
};

export default nextConfig;
