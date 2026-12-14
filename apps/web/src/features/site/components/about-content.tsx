import { ABOUT_SECTIONS, FACILITIES, HISTORY, NAME_MEANING, PENDING, SCHOOL_FACTS } from "../lib/school-info";

// scroll-mt: liên kết nhảy từ menu (/gioi-thieu#…) không bị header dính (h-16) che tiêu đề.
const sectionClass = "scroll-mt-24 space-y-3";
const h2Class = "text-xl font-semibold text-navy";

// F02 – Giới thiệu trường. Nội dung tĩnh lấy từ tài liệu phân tích (mục 1).
export function AboutContent() {
  return (
    <div className="space-y-10">
      <section id={ABOUT_SECTIONS.general.id} className={sectionClass}>
        <h2 className={h2Class}>{ABOUT_SECTIONS.general.label}</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
          {SCHOOL_FACTS.map((fact) => (
            <div key={fact.label} className="contents">
              <dt className="font-medium">{fact.label}</dt>
              <dd className="opacity-90">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id={ABOUT_SECTIONS.history.id} className={sectionClass}>
        <h2 className={h2Class}>{ABOUT_SECTIONS.history.label}</h2>
        {HISTORY.map((p) => (
          <p key={p} className="leading-relaxed">
            {p}
          </p>
        ))}
      </section>

      <section id={ABOUT_SECTIONS.name.id} className={sectionClass}>
        <h2 className={h2Class}>{NAME_MEANING.title}</h2>
        {NAME_MEANING.paragraphs.map((p) => (
          <p key={p} className="leading-relaxed">
            {p}
          </p>
        ))}
      </section>

      <section id={ABOUT_SECTIONS.board.id} className={sectionClass}>
        <h2 className={h2Class}>{ABOUT_SECTIONS.board.label}</h2>
        <ul className="space-y-2">
          <li className="rounded-2xl bg-surface border border-border p-4">
            <p className="font-semibold">Ông Nguyễn Duy Bình</p>
            <p className="text-sm text-muted">Hiệu trưởng (nguyên Hiệu trưởng Trường THPT Bình Hưng Hòa)</p>
          </li>
          <li className="rounded-2xl bg-surface border border-border p-4">
            <p className="font-semibold">Phó hiệu trưởng</p>
            <p className="text-sm text-muted">{PENDING}</p>
          </li>
        </ul>
      </section>

      <section className={sectionClass}>
        <h2 className={h2Class}>Tổ chuyên môn</h2>
        <p className="text-muted">{PENDING}</p>
      </section>

      <section id={ABOUT_SECTIONS.facilities.id} className={sectionClass}>
        <h2 className={h2Class}>{ABOUT_SECTIONS.facilities.label}</h2>
        {FACILITIES.map((p) => (
          <p key={p} className="leading-relaxed">
            {p}
          </p>
        ))}
      </section>
    </div>
  );
}
