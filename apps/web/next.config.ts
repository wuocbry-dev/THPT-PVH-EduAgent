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

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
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
