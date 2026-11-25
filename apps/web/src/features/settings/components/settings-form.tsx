"use client";

import { heroConfigOf, RETENTION_NOTE, type AuthMeDto, type SettingDto, type SettingKey, type UpdateSettingsRequest } from "@pvh/shared";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/shared/lib/api-client";
import { formatDateTime } from "@/shared/lib/format";
import { Alert, Button, DataState, FormActions, Input, Section, Select, useToast } from "@/shared/ui";
import { mediaSrc } from "@/shared/lib/media-url";
import { getHeroMedia, getSettings, updateSettings, type HeroMediaItem } from "../api/settings-api";
import { AI_BUDGET_KEYS, AiBudgetOverview } from "./ai-budget-overview";
import { HeroCropEditor } from "./hero-crop-editor";
import { HeroMediaField } from "./hero-media-field";
import { HeroPreview } from "./hero-preview";
import { HomeSectionsChecklist } from "./home-sections-checklist";

// Bước 49: khoá mà khung "Xem trước banner" đọc theo giá trị đang gõ.
const isHeroKey = (key: string) => key.startsWith("site.") || key === "school.name";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Nhóm khoá theo tiền tố để trang dài dễ dò (thứ tự nhóm = thứ tự hiện).
const GROUPS: { title: string; description?: string; match: (key: string) => boolean }[] = [
  { title: "Thông tin trường", description: "Hiển thị ở đầu trang, chân trang và trang Liên hệ.", match: (k) => k.startsWith("school.") },
  { title: "Trang chủ công khai", match: (k) => k.startsWith("site.") },
  { title: "Báo cáo và nhắc việc", match: (k) => k.startsWith("report.") || k.startsWith("reminder.") },
  { title: "Telegram", match: (k) => k.startsWith("telegram.") },
  { title: "Sao lưu dữ liệu", description: "Sao lưu cơ sở dữ liệu tự động mỗi đêm (xem trang Sao lưu dữ liệu).", match: (k) => k.startsWith("backup.") },
  { title: "Ngưỡng giám sát", description: "Khi chạm ngưỡng, quản trị nhận cảnh báo.", match: (k) => k.startsWith("monitor.") },
  { title: "Trợ lý AI", match: (k) => k.startsWith("agent.") },
  {
    title: "Thư viện số – trợ lý tìm tài liệu",
    description: "Trợ lý chỉ tìm ở nguồn thủ thư cho phép (trang Nguồn tài liệu); mọi đề xuất chờ thủ thư/Ban giám hiệu duyệt.",
    match: (k) => k.startsWith("library."),
  },
  { title: "Lưu giữ dữ liệu", description: RETENTION_NOTE, match: (k) => k.startsWith("retention.") },
  { title: "Giảng dạy và điểm", match: () => true },
];

// F17 – cấu hình hệ thống. Ban giám hiệu xem được; chỉ ADMIN (setting:manage) sửa được.
// Không đặt required trên ô nhập: khóa chưa cấu hình được phép để trống (dùng mặc định), server kiểm tra giá trị.
// Chỉ gửi những khóa đã thay đổi; ô để trống (khóa không bắt buộc) nghĩa là xóa cấu hình.
export function SettingsForm() {
  const toast = useToast();
  const [settings, setSettings] = useState<SettingDto[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  // Bước 46: khung tổng quan ngân sách AI cần quyền xem giám sát (system:read).
  const [canMonitor, setCanMonitor] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Đổi key để các ô nhập nạp lại giá trị mặc định sau khi lưu.
  const [version, setVersion] = useState(0);
  // Giá trị đang gõ (chưa lưu) của các ô liên quan chi phí AI, để khung "Tổng quan ngân sách AI" tính lại ngay.
  const [budgetDraft, setBudgetDraft] = useState<Record<string, string>>({});
  // Bước 49: giá trị đang gõ/chọn của banner trang chủ (khung xem trước) và ảnh/video chọn được làm banner.
  const [heroDraft, setHeroDraft] = useState<Record<string, string>>({});
  const [media, setMedia] = useState<HeroMediaItem[] | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Chỉ đặt state trong callback bất đồng bộ (gọi được từ effect); Thử lại thì xoá lỗi cũ trước.
  function fetchAll() {
    Promise.all([getSettings(), api<AuthMeDto>("/auth/me")])
      .then(([list, me]) => {
        setSettings(list);
        setCanEdit(me.permissions.includes("setting:manage"));
        setCanMonitor(me.permissions.includes("system:read"));
      })
      .catch((err) => setLoadError(errorText(err)));
  }
  useEffect(fetchAll, []);
  const retry = () => {
    setLoadError(null);
    fetchAll();
  };
  function fetchMedia() {
    getHeroMedia()
      .then(setMedia)
      .catch((err) => setMediaError(errorText(err)));
  }
  useEffect(fetchMedia, []);
  const mediaState = {
    items: media,
    error: mediaError,
    retry: () => {
      setMediaError(null);
      fetchMedia();
    },
    onUploaded: (item: HeroMediaItem) => setMedia((list) => [item, ...(list ?? [])]),
    onDeleted: (id: string) => setMedia((list) => list?.filter((m) => m.mediaId !== id) ?? null),
  };
  const setHero = (key: string) => (value: string) => setHeroDraft((d) => ({ ...d, [key]: value }));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!settings) return;
    const form = new FormData(e.currentTarget);
    const changes: UpdateSettingsRequest = {};
    for (const s of settings) {
      if (s.input === "json") continue; // khung tiết chỉnh ở trang Thời khoá biểu
      const value = String(form.get(s.key) ?? "").trim();
      // Khoá chưa cấu hình mà ô vẫn là giá trị mặc định thì không gửi (không lưu cứng mặc định khi quản trị sửa ô khác).
      if (s.value === null && value === s.defaultValue) continue;
      if (value !== (s.value ?? "")) changes[s.key as SettingKey] = value;
    }
    setError(null);
    if (Object.keys(changes).length === 0) {
      setError("Chưa có thay đổi nào để lưu.");
      return;
    }
    setPending(true);
    try {
      setSettings(await updateSettings(changes));
      setVersion((v) => v + 1);
      setBudgetDraft({});
      setHeroDraft({});
      fetchMedia(); // nhãn "đang dùng" của tệp tải lên đổi theo cấu hình vừa lưu
      toast.success("Đã lưu cấu hình.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  const visible = settings?.filter((s) => s.input !== "json") ?? [];
  const used = new Set<string>();
  const groups = GROUPS.map((g) => {
    const items = visible.filter((s) => !used.has(s.key) && g.match(s.key));
    items.forEach((s) => used.add(s.key));
    return { ...g, items };
  }).filter((g) => g.items.length > 0);

  const budgetValues: Record<string, string> = {};
  for (const s of settings ?? []) {
    if (AI_BUDGET_KEYS.includes(s.key)) budgetValues[s.key] = budgetDraft[s.key] ?? s.value ?? s.defaultValue;
  }
  const heroValues: Record<string, string> = {};
  for (const s of settings ?? []) {
    if (isHeroKey(s.key)) heroValues[s.key] = heroDraft[s.key] ?? s.value ?? s.defaultValue;
  }
  const heroConfig = heroConfigOf(heroValues);
  const heroImage = media?.find((m) => m.kind === "IMAGE" && m.mediaId === heroValues["site.hero_media_id"]) ?? null;
  const heroVideo = media?.find((m) => m.kind === "VIDEO" && m.mediaId === heroValues["site.hero_video_id"]) ?? null;
  const heroVideoUrl = heroValues["site.hero_kind"] === "video" && heroVideo ? mediaSrc(heroVideo.url) : null;
  function trackDrafts(e: FormEvent<HTMLFormElement>) {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    if (!target.name) return;
    if (AI_BUDGET_KEYS.includes(target.name)) setBudgetDraft((d) => ({ ...d, [target.name]: target.value }));
    if (isHeroKey(target.name)) setHeroDraft((d) => ({ ...d, [target.name]: target.value }));
  }

  return (
    <DataState loading={!settings} error={loadError} onRetry={retry} hasData={!!settings}>
      <form key={version} onSubmit={onSubmit} onChange={trackDrafts} className="max-w-3xl space-y-8">
        {!canEdit && <Alert tone="info">Bạn chỉ có quyền xem. Chỉ quản trị hệ thống mới sửa được cấu hình.</Alert>}
        {groups.map((g) => (
          <Section key={g.title} title={g.title} description={g.description}>
            <div className="space-y-5">
              {g.items.map((s) => {
                const id = `cau-hinh-${s.key.replaceAll(".", "-")}`;
                const hintId = `${id}-goi-y`;
                // Ba khoá loại/ảnh/video banner là một ô chung (HeroMediaField), đặt ở vị trí của site.hero_kind.
                // Độ phóng (site.hero_zoom) nằm trong ô căn chỉnh (site.hero_focus).
                if (s.input === "media" || s.input === "video" || s.key === "site.hero_zoom") return null;
                if (s.key === "site.hero_kind") {
                  const saved = (key: string) => settings?.find((x) => x.key === key)?.value ?? "";
                  return (
                    <HeroMediaField
                      key={s.key}
                      initial={{
                        kind: s.value === "video" ? "video" : "image",
                        imageId: saved("site.hero_media_id"),
                        videoId: saved("site.hero_video_id"),
                      }}
                      disabled={!canEdit}
                      media={mediaState}
                      onChange={(key, value) => setHero(key)(value)}
                    />
                  );
                }
                return (
                  <div key={s.key} className="space-y-1.5">
                    <label htmlFor={["focus", "checklist"].includes(s.input) ? undefined : id} className="block text-sm font-medium">
                      {s.label}
                    </label>
                    {s.input === "focus" ? (
                      <HeroCropEditor
                        initial={{ focus: s.value ?? s.defaultValue, zoom: settings?.find((x) => x.key === "site.hero_zoom")?.value ?? "100" }}
                        layout={heroConfig.layout}
                        height={heroConfig.height}
                        imageUrl={heroImage ? mediaSrc(heroImage.url) : null}
                        videoUrl={heroVideoUrl}
                        disabled={!canEdit}
                        describedBy={hintId}
                        onChange={(key, value) => setHero(key)(value)}
                      />
                    ) : s.input === "checklist" ? (
                      <HomeSectionsChecklist name={s.key} value={s.value ?? ""} disabled={!canEdit} describedBy={hintId} onChange={setHero(s.key)} />
                    ) : s.input === "select" ? (
                      <Select id={id} name={s.key} defaultValue={s.value ?? s.defaultValue} disabled={!canEdit} aria-describedby={hintId} className="sm:w-72">
                        {(s.options ?? []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </Select>
                    ) : s.input === "toggle" ? (
                      <Select id={id} name={s.key} defaultValue={s.value ?? s.defaultValue} disabled={!canEdit} aria-describedby={hintId} className="sm:w-48">
                        <option value="true">Bật</option>
                        <option value="false">Tắt</option>
                      </Select>
                    ) : (
                      <Input
                        id={id}
                        name={s.key}
                        type={s.input}
                        defaultValue={s.value ?? ""}
                        placeholder={s.defaultValue ? `Mặc định: ${s.defaultValue}` : "Chưa cấu hình"}
                        disabled={!canEdit}
                        min={s.input === "number" ? 1 : undefined}
                        max={s.input === "number" ? 168 : undefined}
                        aria-describedby={hintId}
                        className={s.input === "number" || s.input === "time" ? "sm:w-48" : undefined}
                      />
                    )}
                    <p id={hintId} className="text-sm text-muted">
                      {s.description}
                      {s.updatedAt && (
                        <span className="mt-0.5 block text-xs">
                          Sửa lần cuối {formatDateTime(s.updatedAt)}
                          {s.updatedByName ? ` bởi ${s.updatedByName}` : ""}
                        </span>
                      )}
                    </p>
                  </div>
                );
              })}
              {g.title === "Trợ lý AI" && canMonitor && <AiBudgetOverview values={budgetValues} />}
              {g.title === "Trang chủ công khai" && (
                <HeroPreview
                  values={heroValues}
                  imageUrl={heroImage ? mediaSrc(heroImage.url) : null}
                  schoolName={heroValues["school.name"] || "Trường THPT Phan Văn Hớn"}
                  videoUrl={heroVideoUrl}
                />
              )}
            </div>
          </Section>
        ))}
        <p className="text-sm text-muted">API key, token và các bí mật khác không lưu ở đây mà nằm trong file .env của máy chủ.</p>
        {error && <Alert tone="danger">{error}</Alert>}
        {canEdit && (
          <FormActions>
            <Button type="submit" loading={pending}>
              Lưu cấu hình
            </Button>
          </FormActions>
        )}
      </form>
    </DataState>
  );
}
