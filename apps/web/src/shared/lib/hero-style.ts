import type { HeroConfig, HeroHeight, HeroLayout, HeroOverlay } from "@pvh/shared";

// Vị trí và độ phóng của ảnh/video banner: phủ kín khung rồi phóng quanh đúng điểm lấy nét (giống ô căn chỉnh ở Cấu hình).
export function heroMediaStyle({ focus, zoom }: Pick<HeroConfig, "focus" | "zoom">) {
  const point = `${focus.x}% ${focus.y}%`;
  return zoom > 100 ? { objectPosition: point, transform: `scale(${zoom / 100})`, transformOrigin: point } : { objectPosition: point };
}

// Bước 49 – cấu hình banner (giá trị thuần từ @pvh/shared) → lớp Tailwind, dùng chung cho trang chủ (features/site) và khung
// xem trước ở Cấu hình (features/settings, client: không nhập được index của site vì có hàm next/cache). Mọi lớp viết nguyên văn ở đây (trong apps/web)
// để Tailwind quét được; không ghép chuỗi lớp động. Không import gì lúc chạy ngoài @pvh/shared (unit test ở apps/api/test).

// Chiều cao: svh, điện thoại thấp hơn máy tính; luôn có chiều cao tối thiểu để chữ không tràn. "Bằng bố cục" thấp hơn một bậc.
const HEIGHTS: Record<HeroLayout, Record<HeroHeight, string>> = {
  full: {
    low: "min-h-[22rem] md:min-h-[60svh]",
    medium: "min-h-[26rem] md:min-h-[75svh]",
    high: "min-h-[30rem] md:min-h-[90svh]",
  },
  contained: {
    low: "min-h-[20rem] md:min-h-[48svh]",
    medium: "min-h-[22rem] md:min-h-[60svh]",
    high: "min-h-[26rem] md:min-h-[75svh]",
  },
};

// Lớp phủ = một lớp đều + một lớp chuyển màu đậm dần về phía chữ (màu hero-to: tối ở cả chế độ sáng và tối).
// Độ phủ hiệu dụng ở vùng có chữ (trên ảnh trắng, mức nhạt): 1 − (1 − 0,20)(1 − 0,65) = 0,72 → chữ trắng ≈ 5,1:1 (≥ 4,5:1).
// Điện thoại/máy tính bảng: chữ có thể chiếm gần hết chiều cao nên phủ dọc từ dưới lên, đỉnh vẫn ≥ 0,72.
// Từ lg: chữ nằm trong ≤ 66% bề ngang bên trái nên phủ ngang, nửa phải để lộ ảnh.
// "none" (mặc định) không phủ gì, chữ chỉ dựa vào bóng chữ (.hero-text ở globals.css) nên KHÔNG bảo đảm 4,5:1 trên ảnh sáng.
const OVERLAY_BASE: Record<HeroOverlay, string> = {
  none: "",
  light: "bg-hero-to/20",
  medium: "bg-hero-to/30",
  strong: "bg-hero-to/45",
};
type OverlayMode = "responsive" | "desktop" | "mobile";
const OVERLAY_GRADIENT: Record<OverlayMode, Record<HeroOverlay, string>> = {
  responsive: {
    none: "",
    light:
      "bg-linear-to-t from-hero-to/85 to-hero-to/65 lg:bg-linear-to-r lg:from-hero-to/85 lg:via-hero-to/65 lg:via-66% lg:to-transparent",
    medium:
      "bg-linear-to-t from-hero-to/88 to-hero-to/70 lg:bg-linear-to-r lg:from-hero-to/88 lg:via-hero-to/70 lg:via-66% lg:to-transparent",
    strong:
      "bg-linear-to-t from-hero-to/92 to-hero-to/75 lg:bg-linear-to-r lg:from-hero-to/92 lg:via-hero-to/75 lg:via-66% lg:to-hero-to/20",
  },
  // Khung xem trước ở trang Cấu hình: dựng đúng kiểu máy tính hoặc điện thoại bất kể màn hình của người đang sửa.
  desktop: {
    none: "",
    light: "bg-linear-to-r from-hero-to/85 via-hero-to/65 via-66% to-transparent",
    medium: "bg-linear-to-r from-hero-to/88 via-hero-to/70 via-66% to-transparent",
    strong: "bg-linear-to-r from-hero-to/92 via-hero-to/75 via-66% to-hero-to/20",
  },
  mobile: {
    none: "",
    light: "bg-linear-to-t from-hero-to/85 to-hero-to/65",
    medium: "bg-linear-to-t from-hero-to/88 to-hero-to/70",
    strong: "bg-linear-to-t from-hero-to/92 to-hero-to/75",
  },
};

export interface HeroStyle {
  // Khung ngoài: tràn hai mép + sát header, hoặc thẳng mép nội dung + bo góc.
  frame: string;
  height: string;
  overlayBase: string;
  overlayGradient: string;
  // Lớp bọc phần chữ (tràn màn hình thì chữ thẳng mép với nội dung bên dưới).
  inner: string;
  media: ReturnType<typeof heroMediaStyle>;
}

export function heroStyle(config: Pick<HeroConfig, "layout" | "height" | "overlay" | "focus" | "zoom">, mode: OverlayMode = "responsive"): HeroStyle {
  const full = config.layout === "full";
  return {
    frame: full ? "full-bleed -mt-8" : "rounded-2xl shadow-(--shadow-card)",
    height: HEIGHTS[config.layout][config.height],
    overlayBase: OVERLAY_BASE[config.overlay],
    overlayGradient: OVERLAY_GRADIENT[mode][config.overlay],
    inner: full ? "mx-auto w-full max-w-7xl px-4 sm:px-6" : "w-full px-5 sm:px-10",
    media: heroMediaStyle(config),
  };
}

// Tỉ lệ chiều cao của banner trong khung xem trước (khung giả lập màn hình, không dùng svh của trang Cấu hình).
export const PREVIEW_HEIGHT: Record<HeroLayout, Record<HeroHeight, string>> = {
  full: { low: "h-[60%]", medium: "h-[75%]", high: "h-[90%]" },
  contained: { low: "h-[48%]", medium: "h-[60%]", high: "h-[75%]" },
};
