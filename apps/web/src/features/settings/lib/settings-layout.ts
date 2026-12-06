import { normalizeSearch, parseHomeSections, HOME_SECTIONS, RETENTION_NOTE } from "@pvh/shared";

// Cách xếp trang Cấu hình: mục (menu trái) → ô hiện sẵn + nhóm thu gọn. Nguồn duy nhất của vị trí mỗi khoá; khoá mới chưa xếp
// tự rơi vào nhóm "Khác" của mục Hệ thống nên không bao giờ mất (unit test ở apps/api/test/settings-layout.spec.ts nhắc xếp chỗ).

export type Value = (key: string) => string;

export interface SettingGroup {
  id: string;
  title: string;
  keys: string[];
  // Dòng tóm tắt khi thu gọn, để không phải mở ra mới biết giá trị.
  summary: (v: Value) => string;
  // Lời nhắc luôn hiện khi mở nhóm.
  note?: string;
  // Nội dung không phải ô nhập (khung xem trước, bảng chi phí).
  custom?: "hero-preview" | "ai-budget";
}

export interface SettingTab {
  id: string;
  label: string;
  // Ô hiện sẵn; một mảng con = các ô xếp cạnh nhau trên một hàng.
  main: (string | string[])[];
  groups: SettingGroup[];
}

// Khoá nằm chung trong ô của khoá khác: ảnh/video banner (site.hero_kind), độ phóng (site.hero_focus).
export const MERGED_KEYS: Record<string, string> = {
  "site.hero_media_id": "site.hero_kind",
  "site.hero_video_id": "site.hero_kind",
  "site.hero_zoom": "site.hero_focus",
};

// Ô phụ thuộc một công tắc: công tắc tắt thì ẩn (trừ khi đang tìm kiếm, đang sửa dở hoặc có lỗi).
export const DEPENDS_ON: Record<string, string> = {
  "agent.student_daily_per_user": "agent.students_enabled",
  "agent.student_daily_cost_usd": "agent.students_enabled",
  "agent.public_hourly_per_ip": "agent.public_enabled",
  "agent.public_daily_cost_usd": "agent.public_enabled",
  "library.scout_auto_schedule": "library.scout_enabled",
  "library.scout_time": "library.scout_enabled",
  "library.scout_daily_max": "library.scout_enabled",
  "library.scout_manual_daily_max": "library.scout_enabled",
  "library.scout_manual_per_user": "library.scout_enabled",
  "mail.per_minute": "mail.notify_enabled",
  "mail.daily_max": "mail.notify_enabled",
};

// Lời nhắc quan trọng luôn hiện dưới ô (không giấu trong nút ⓘ).
export const VISIBLE_NOTES: Record<string, string> = {
  "agent.students_enabled": "Chỉ bật khi nhà trường đã đồng ý.",
  "agent.public_enabled": "Chỉ bật khi nhà trường đã đồng ý.",
};

const onOff = (v: Value, key: string, on: string) => (v(key) === "true" ? `Đang bật · ${on}` : "Đang tắt");

// "1440,60" → "trước 1 ngày, 1 giờ".
export function offsetsText(value: string): string {
  const parts = value
    .split(",")
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => (n % 1440 === 0 ? `${n / 1440} ngày` : n % 60 === 0 ? `${n / 60} giờ` : `${n} phút`));
  return parts.length ? `nhắc trước ${parts.join(", ")}` : "không nhắc sự kiện";
}

export const SETTINGS_TABS: SettingTab[] = [
  {
    id: "truong",
    label: "Thông tin trường",
    main: [["school.name", "school.phone"], ["school.address", "school.email"], ["school.map_url"]],
    groups: [],
  },
  {
    id: "trang-chu",
    label: "Trang chủ",
    main: ["site.hero_kind", ["site.hero_layout", "site.hero_height", "site.hero_overlay"], "site.hero_focus"],
    groups: [
      {
        id: "xem-truoc",
        title: "Xem trước banner",
        keys: [],
        custom: "hero-preview",
        summary: () => "Máy tính và điện thoại",
      },
      {
        id: "chu-banner",
        title: "Chữ trên banner",
        keys: ["site.hero_badge", "site.hero_tagline"],
        summary: (v) => v("site.hero_badge") || "Mặc định",
      },
      {
        id: "khoi",
        title: "Các khối trên trang chủ",
        keys: ["site.home_sections"],
        summary: (v) => `${parseHomeSections(v("site.home_sections")).length}/${HOME_SECTIONS.length} khối đang bật`,
      },
    ],
  },
  {
    id: "thong-bao",
    label: "Thông báo",
    main: ["telegram.bot_enabled", "telegram.review_notify", "telegram.admin_alerts", "mail.notify_enabled", "report.daily_time", "reminder.hours_before"],
    groups: [
      {
        id: "gioi-han-email",
        title: "Giới hạn gửi email",
        keys: ["mail.per_minute", "mail.daily_max"],
        summary: (v) => (v("mail.notify_enabled") === "true" ? `${v("mail.per_minute")}/phút · ${v("mail.daily_max")}/ngày` : "Email đang tắt"),
      },
      {
        id: "gio-yen-lang",
        title: "Giờ yên lặng",
        keys: ["notify.quiet_start", "notify.quiet_end"],
        summary: (v) => `${v("notify.quiet_start")} – ${v("notify.quiet_end")}`,
      },
      {
        id: "nhac-su-kien",
        title: "Sự kiện và thông báo quan trọng",
        keys: ["notify.event_default_offsets", "notify.teacher_important_per_week"],
        summary: (v) => `${offsetsText(v("notify.event_default_offsets"))} · giáo viên ${v("notify.teacher_important_per_week")} lần/tuần`,
      },
    ],
  },
  {
    id: "tro-ly-ai",
    label: "Trợ lý AI",
    main: ["agent.enabled", "agent.sensitive_tools", "agent.monthly_budget_usd"],
    groups: [
      {
        id: "ai-nhan-su",
        title: "Hạn mức nhân sự",
        keys: ["agent.daily_per_user", "agent.daily_total", "agent.daily_cost_usd", "agent.hourly_alert"],
        summary: (v) => `${v("agent.daily_per_user")} lệnh/người · ${v("agent.daily_cost_usd")} USD/ngày`,
      },
      {
        id: "ai-tu-dong",
        title: "Chạy tự động và kế hoạch",
        keys: ["agent.proactive_daily_cost_usd", "agent.routines_per_user", "agent.plan_max_steps", "agent.brief_holidays"],
        summary: (v) => `${v("agent.proactive_daily_cost_usd")} USD/ngày · kế hoạch ${v("agent.plan_max_steps")} bước`,
      },
      {
        id: "ai-hoc-sinh",
        title: "Hỏi bài (học sinh)",
        keys: ["agent.students_enabled", "agent.student_daily_per_user", "agent.student_daily_cost_usd"],
        summary: (v) => onOff(v, "agent.students_enabled", `${v("agent.student_daily_per_user")} câu/em · ${v("agent.student_daily_cost_usd")} USD/ngày`),
      },
      {
        id: "ai-website",
        title: "Hỏi nhà trường (website)",
        keys: ["agent.public_enabled", "agent.public_hourly_per_ip", "agent.public_daily_cost_usd"],
        summary: (v) => onOff(v, "agent.public_enabled", `${v("agent.public_hourly_per_ip")} câu/giờ · ${v("agent.public_daily_cost_usd")} USD/ngày`),
      },
      {
        id: "ai-thu-vien",
        title: "Chi phí trợ lý thư viện",
        keys: ["agent.library_scout_daily_cost_usd"],
        summary: (v) => `${v("agent.library_scout_daily_cost_usd")} USD/ngày${v("library.scout_enabled") === "true" ? "" : " · trợ lý đang tắt"}`,
      },
      { id: "ai-chi-phi", title: "Tổng quan chi phí", keys: [], custom: "ai-budget", summary: () => "Trần và chi phí 7 ngày" },
    ],
  },
  {
    id: "thu-vien",
    label: "Thư viện số",
    main: ["library.scout_enabled", "library.scout_auto_schedule", "library.scout_time"],
    groups: [
      {
        id: "han-muc-de-xuat",
        title: "Hạn mức đề xuất",
        keys: ["library.scout_daily_max", "library.scout_manual_daily_max", "library.scout_manual_per_user"],
        summary: (v) =>
          v("library.scout_enabled") === "true"
            ? `Tự động ${v("library.scout_daily_max")}/ngày · theo yêu cầu ${v("library.scout_manual_daily_max")}/ngày`
            : "Trợ lý đang tắt",
      },
      {
        id: "tu-an",
        title: "Tự ẩn tài liệu bị báo",
        keys: ["library.report_hide_threshold"],
        summary: (v) => `Khi đủ ${v("library.report_hide_threshold")} người báo`,
      },
    ],
  },
  {
    id: "hoc-vu",
    label: "Học vụ",
    main: ["teaching.default_quota", "academic.graduate_lock_days", "academic.elective_review_below"],
    groups: [
      {
        id: "phieu-lien-lac",
        title: "Phiếu liên lạc",
        keys: ["report.authority_line", "report.show_national_motto"],
        summary: (v) => `${v("report.authority_line") || "Không in dòng cơ quan chủ quản"} · ${v("report.show_national_motto") === "true" ? "có" : "không"} quốc hiệu`,
      },
    ],
  },
  {
    id: "he-thong",
    label: "Hệ thống",
    main: ["backup.time"],
    groups: [
      {
        id: "mang-xa-hoi",
        title: "Mạng xã hội",
        keys: ["social.enabled", "social.zalo_manual", "social.hashtags", "social.daily_max", "social.late_max_minutes"],
        summary: (v) => onOff(v, "social.enabled", `${v("social.daily_max")} bài/kênh/ngày · đăng bù ${v("social.late_max_minutes")} phút`),
      },
      {
        id: "nguong-canh-bao",
        title: "Ngưỡng cảnh báo",
        keys: [
          "monitor.error_spike",
          "monitor.job_failures",
          "monitor.login_failures",
          "monitor.mail_fail_rate",
          "monitor.r2_quota_gb",
          "monitor.r2_warn_percent",
        ],
        summary: (v) => `Lỗi ${v("monitor.error_spike")} · sai mật khẩu ${v("monitor.login_failures")} · kho ${v("monitor.r2_warn_percent")}%`,
      },
      {
        id: "luu-giu",
        title: "Lưu giữ dữ liệu",
        note: RETENTION_NOTE,
        keys: [
          "retention.audit_days",
          "retention.audit_sensitive_days",
          "retention.notifications_read_days",
          "retention.announcement_reads_days",
          "retention.library_views_days",
          "retention.quiz_attempts_days",
          "retention.agent_actions_days",
          "retention.email_deliveries_days",
        ],
        summary: (v) => `Nhật ký ${v("retention.audit_days")} ngày · nhạy cảm ${v("retention.audit_sensitive_days")} ngày`,
      },
    ],
  },
];

export const OTHER_GROUP_ID = "khac";

// Mục kèm nhóm "Khác" cho khoá chưa được xếp chỗ.
export function tabsFor(keys: readonly string[]): SettingTab[] {
  const placed = new Set(SETTINGS_TABS.flatMap(tabKeys));
  const rest = keys.filter((k) => !placed.has(k) && !MERGED_KEYS[k]);
  if (rest.length === 0) return SETTINGS_TABS;
  return SETTINGS_TABS.map((t) =>
    t.id === "he-thong" ? { ...t, groups: [...t.groups, { id: OTHER_GROUP_ID, title: "Khác", keys: rest, summary: () => `${rest.length} ô` }] } : t,
  );
}

export function tabKeys(tab: SettingTab): string[] {
  return [...tab.main.flat(), ...tab.groups.flatMap((g) => g.keys)];
}

// Khoá nằm ở mục nào, nhóm nào (null = hiện sẵn). Khoá gộp tính theo ô chứa nó.
export function locate(tabs: SettingTab[], key: string): { tabId: string; groupId: string | null } | null {
  const target = MERGED_KEYS[key] ?? key;
  for (const t of tabs) {
    if (t.main.flat().includes(target)) return { tabId: t.id, groupId: null };
    const g = t.groups.find((x) => x.keys.includes(target));
    if (g) return { tabId: t.id, groupId: g.id };
  }
  return null;
}

// Tìm không dấu theo mọi từ, trong nhãn + mô tả + tên mục + tên nhóm.
export function searchKeys(tabs: SettingTab[], query: string, textOf: (key: string) => string): { title: string; keys: string[] }[] {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hit = (key: string, title: string) => {
    const merged = Object.keys(MERGED_KEYS).filter((k) => MERGED_KEYS[k] === key);
    const text = normalizeSearch([title, ...[key, ...merged].map(textOf)].join(" "));
    return words.every((w) => text.includes(w));
  };
  return tabs
    .flatMap((t) => [
      { title: t.label, keys: t.main.flat() },
      ...t.groups.map((g) => ({ title: `${t.label} › ${g.title}`, keys: g.keys })),
    ])
    .map((s) => ({ title: s.title, keys: s.keys.filter((k) => hit(k, s.title)) }))
    .filter((s) => s.keys.length > 0);
}
