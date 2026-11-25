"use client";

import { useEffect, useRef, type ReactNode } from "react";

// Khối trang chủ hiện dần khi cuộn tới (bước 49). HTML từ máy chủ luôn hiện đủ: lớp ẩn chỉ gắn SAU khi JS chạy, và chỉ cho
// khối đang nằm dưới màn hình đầu tiên (khối đã thấy thì không ẩn, tránh nháy). Giảm chuyển động hoặc trình duyệt không có
// IntersectionObserver → không làm gì. CSS ở globals.css (.reveal-pending/.reveal-shown, khi in luôn hiện).
export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight) return;
    el.classList.add("reveal-pending");
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        el.classList.add("reveal-shown");
        el.classList.remove("reveal-pending");
        observer.disconnect();
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.classList.remove("reveal-pending");
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
