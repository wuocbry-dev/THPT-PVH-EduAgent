import { parseHomeSections } from "@pvh/shared";
import { Fragment, Suspense } from "react";
import { getSiteSettings } from "../api/get-site-settings";
import { HomeHero, HomeHeroFallback } from "./home/home-hero";
import { HOME_BLOCKS } from "./home/home-sections";

// F01 – Trang chủ (bước 49): banner ảnh/video (tràn màn hình hoặc bằng bố cục) rồi các khối bật/tắt bằng site.home_sections,
// thứ tự cố định. Đọc cấu hình qua `use cache` (tag "settings", "posts") nên trang vẫn prerender; mỗi khối tự ẩn khi thiếu dữ liệu.
async function HomeContent() {
  const settings = await getSiteSettings();
  const sections = parseHomeSections(settings["site.home_sections"]);
  return (
    <div className="space-y-14">
      <HomeHero settings={settings} />
      {sections.map((key) => (
        <Fragment key={key}>{HOME_BLOCKS[key]()}</Fragment>
      ))}
    </div>
  );
}

export function HomePage() {
  return (
    <Suspense fallback={<HomeHeroFallback />}>
      <HomeContent />
    </Suspense>
  );
}
