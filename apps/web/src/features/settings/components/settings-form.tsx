"use client";

import { heroConfigOf, type AuthMeDto, type SettingDto, type SettingKey, type UpdateSettingsRequest } from "@pvh/shared";
import { ChevronRight, Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError } from "@/shared/lib/api-client";
import { mediaSrc } from "@/shared/lib/media-url";
import { Alert, Button, cn, DataState, EmptyState, FormActions, Input, useToast } from "@/shared/ui";
import { getHeroMedia, getSettings, updateSettings, type HeroMediaItem } from "../api/settings-api";
import { DEPENDS_ON, locate, MERGED_KEYS, searchKeys, tabKeys, tabsFor, type SettingGroup } from "../lib/settings-layout";
import { aiBudgetSummary, AiBudgetOverview } from "./ai-budget-overview";
import { HeroCropEditor } from "./hero-crop-editor";
import { HeroMediaField } from "./hero-media-field";
import { HeroPreview } from "./hero-preview";
import { HomeSectionsChecklist } from "./home-sections-checklist";
import { ChangedDot, SettingField, settingId } from "./setting-field";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Giá trị đang hiện khi chưa sửa: đã lưu → mặc định; khoá được để trống thì ô trống (gợi ý mặc định nằm ở placeholder).
const savedValue = (s: SettingDto) => s.value ?? (s.optional ? "" : s.defaultValue);

// F17 – cấu hình hệ thống. Ban giám hiệu xem được; chỉ ADMIN (setting:manage) sửa được. Trang chia mục (settings-layout.ts), mỗi lúc
// hiện một mục (?muc=…). Giá trị đang gõ giữ ở `draft` nên đổi mục, thu gọn nhóm hay tìm kiếm đều không mất; nút Lưu gửi chung
// mọi mục, chỉ những khoá đã đổi. Lỗi của ô nào thì mở đúng mục và nhóm chứa ô đó.
export function SettingsForm() {
  const toast = useToast();
  const params = useSearchParams();
  const [settings, setSettings] = useState<SettingDto[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  // Bước 46: khung tổng quan ngân sách AI cần quyền xem giám sát (system:read).
  const [canMonitor, setCanMonitor] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  // Tăng sau khi lưu/bỏ thay đổi để các ô có state riêng (banner, khối trang chủ) nạp lại.
  const [version, setVersion] = useState(0);
  const [media, setMedia] = useState<HeroMediaItem[] | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  // Khoá cần đưa tới sau khi vẽ lại (ô bị lỗi khi lưu).
  const focusKey = useRef<string | null>(null);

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
  function fetchMedia() {
    getHeroMedia()
      .then(setMedia)
      .catch((err) => setMediaError(errorText(err)));
  }
  useEffect(fetchMedia, []);

  // Chạy sau mỗi lần vẽ: mục/nhóm chứa ô lỗi có thể hiện ở lần vẽ sau (đổi ?muc= là cập nhật riêng).
  useEffect(() => {
    const key = focusKey.current;
    if (!key) return;
    const row = document.querySelector<HTMLElement>(`[data-setting="${MERGED_KEYS[key] ?? key}"]`);
    const input = document.getElementById(settingId(key));
    if (!row || (input instanceof HTMLInputElement && input.disabled)) return;
    focusKey.current = null;
    row.scrollIntoView({ block: "center" });
    input?.focus({ preventScroll: true });
  });

  const list = (settings ?? []).filter((s) => s.input !== "json"); // khoá JSON chỉnh ở trang riêng (khung tiết, công thức điểm)
  const byKey = new Map<string, SettingDto>(list.map((s) => [s.key, s]));
  const valueOf = (key: string) => {
    const s = byKey.get(key);
    return draft[key] ?? (s ? savedValue(s) : "");
  };
  // Giá trị có hiệu lực (ô trống = mặc định): cho dòng tóm tắt, khung xem trước, bảng chi phí.
  const effective = (key: string) => valueOf(key) || (byKey.get(key)?.defaultValue ?? "");
  const isChanged = (key: string) => {
    const s = byKey.get(key);
    return !!s && draft[key] !== undefined && draft[key].trim() !== savedValue(s);
  };
  const withMerged = (key: string) => [key, ...Object.keys(MERGED_KEYS).filter((k) => MERGED_KEYS[k] === key)];
  const changedKeys = list.map((s) => s.key as string).filter(isChanged);
  const countChanged = (keys: string[]) => keys.filter((k) => withMerged(k).some(isChanged)).length;

  const tabs = tabsFor(list.map((s) => s.key));
  const tab = tabs.find((t) => t.id === params.get("muc")) ?? tabs[0]!;
  function selectTab(id: string) {
    // replaceState được Next đồng bộ với useSearchParams, không tải lại trang.
    window.history.replaceState(null, "", `?muc=${id}`);
    setQuery("");
  }
  // Điện thoại: thanh mục cuộn ngang, đưa mục đang mở vào giữa.
  const nav = useRef<HTMLElement>(null);
  const loaded = settings !== null;
  useEffect(() => {
    const el = nav.current;
    const active = el?.querySelector<HTMLElement>("[aria-current]");
    if (el && active) el.scrollLeft = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
  }, [tab.id, loaded]);
  const set = (key: string, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setFieldErrors((e) => (e[key] ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)) : e));
  };
  function toggleGroup(id: string) {
    setOpenGroups((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function discard() {
    setDraft({});
    setFieldErrors({});
    setError(null);
    setVersion((v) => v + 1);
  }

  // Mở đúng mục + nhóm chứa ô lỗi đầu tiên rồi đưa tới ô đó.
  function showErrors(errors: Record<string, string>) {
    const first = Object.keys(errors).map((k) => ({ k, at: locate(tabs, k) })).find((x) => x.at);
    if (first?.at) {
      const { tabId, groupId } = first.at;
      selectTab(tabId);
      if (groupId) setOpenGroups((cur) => new Set(cur).add(groupId));
      focusKey.current = first.k;
    }
    setFieldErrors(errors);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (changedKeys.length === 0) return;
    const changes: UpdateSettingsRequest = {};
    for (const key of changedKeys) changes[key as SettingKey] = draft[key]!.trim();
    setError(null);
    setFieldErrors({});
    setPending(true);
    try {
      setSettings(await updateSettings(changes));
      discard();
      fetchMedia(); // nhãn "đang dùng" của tệp tải lên đổi theo cấu hình vừa lưu
      toast.success("Đã lưu cấu hình.");
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields : undefined;
      const perKey = Object.fromEntries(Object.entries(fields ?? {}).flatMap(([k, m]) => (byKey.has(k) && m?.[0] ? [[k, m[0]]] : [])));
      if (Object.keys(perKey).length > 0) {
        setError(`Chưa lưu được: ${Object.keys(perKey).length} ô chưa đúng.`);
        showErrors(perKey);
      } else setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  const mediaState = {
    items: media,
    error: mediaError,
    retry: () => {
      setMediaError(null);
      fetchMedia();
    },
    onUploaded: (item: HeroMediaItem) => setMedia((cur) => [item, ...(cur ?? [])]),
    onDeleted: (id: string) => setMedia((cur) => cur?.filter((m) => m.mediaId !== id) ?? null),
  };
  const heroValues = Object.fromEntries(list.map((s) => [s.key, valueOf(s.key)]));
  const heroConfig = heroConfigOf(heroValues);
  const heroImage = media?.find((m) => m.kind === "IMAGE" && m.mediaId === valueOf("site.hero_media_id")) ?? null;
  const heroVideo = media?.find((m) => m.kind === "VIDEO" && m.mediaId === valueOf("site.hero_video_id")) ?? null;
  const imageUrl = heroImage ? mediaSrc(heroImage.url) : null;
  const videoUrl = heroConfig.kind === "video" && heroVideo ? mediaSrc(heroVideo.url) : null;
  const budgetValues = Object.fromEntries(list.map((s) => [s.key, effective(s.key)]));
  const budget = aiBudgetSummary(budgetValues);

  function field(key: string, stacked = false): ReactNode {
    const s = byKey.get(key);
    if (!s) return null;
    const errorOf = withMerged(key).map((k) => fieldErrors[k]).find(Boolean);
    let children: ReactNode;
    if (key === "site.hero_kind") {
      children = (
        <HeroMediaField
          key={version}
          initial={{ kind: valueOf(key) === "video" ? "video" : "image", imageId: valueOf("site.hero_media_id"), videoId: valueOf("site.hero_video_id") }}
          disabled={!canEdit}
          media={mediaState}
          onChange={set}
        />
      );
    } else if (s.input === "focus") {
      children = (
        <HeroCropEditor
          key={version}
          initial={{ focus: valueOf(key), zoom: valueOf("site.hero_zoom") }}
          layout={heroConfig.layout}
          height={heroConfig.height}
          imageUrl={imageUrl}
          videoUrl={videoUrl}
          disabled={!canEdit}
          onChange={set}
        />
      );
    } else if (s.input === "checklist") {
      children = <HomeSectionsChecklist key={version} value={valueOf(key)} disabled={!canEdit} onChange={(v) => set(key, v)} />;
    }
    return (
      <SettingField
        key={key}
        setting={key === "site.hero_kind" ? { ...s, label: "Ảnh hoặc video banner" } : s}
        value={valueOf(key)}
        onChange={(v) => set(key, v)}
        disabled={!canEdit}
        changed={withMerged(key).some(isChanged)}
        error={errorOf}
        stacked={stacked}
      >
        {children}
      </SettingField>
    );
  }

  // Ô phụ thuộc công tắc đang tắt thì ẩn, trừ khi đang sửa dở hoặc có lỗi.
  const isShown = (key: string) => {
    const on = DEPENDS_ON[key];
    return !on || valueOf(on) === "true" || isChanged(key) || !!fieldErrors[key];
  };
  function rows(keys: (string | string[])[]): ReactNode {
    const hidden = keys.flat().filter((k) => !isShown(k));
    return (
      <>
        {keys.map((k) => {
          if (!Array.isArray(k)) return isShown(k) ? field(k) : null;
          const shown = k.filter(isShown);
          return (
            <div key={k.join()} className={cn("grid gap-x-4 gap-y-3 py-2", k.length > 2 ? "sm:grid-cols-3" : k.length === 2 && "sm:grid-cols-2")}>
              {shown.map((x) => field(x, true))}
            </div>
          );
        })}
        {hidden.length > 0 && (
          <p className="py-2 text-sm text-muted">
            {hidden.length} ô khác hiện khi bật “{byKey.get(DEPENDS_ON[hidden[0]!]!)?.label}”.
          </p>
        )}
      </>
    );
  }

  function group(g: SettingGroup): ReactNode {
    if (g.custom === "ai-budget" && !canMonitor) return null;
    const open = openGroups.has(g.id);
    const changed = countChanged(g.keys);
    const summary = g.custom === "ai-budget" ? `Trần ${budget.monthText}/30 ngày` : g.summary(effective);
    return (
      <div key={g.id} className="rounded-xl border border-border">
        <h3>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`nhom-${g.id}`}
            onClick={() => toggleGroup(g.id)}
            className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl px-3 py-2 text-left transition-colors duration-150 hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <ChevronRight className={cn("size-4 shrink-0 text-muted transition-transform duration-150", open && "rotate-90")} aria-hidden />
            <span className="text-sm font-semibold text-navy">{g.title}</span>
            {changed > 0 && <ChangedDot label={`${changed} thay đổi chưa lưu`} count={changed} />}
            <span className="ml-auto min-w-0 truncate pl-7 text-sm text-muted sm:pl-0">{summary}</span>
          </button>
        </h3>
        {open && (
          <div id={`nhom-${g.id}`} className="border-t border-border px-3 py-1">
            {g.note && <p className="py-2 text-sm text-warning">{g.note}</p>}
            {g.custom === "hero-preview" && <HeroPreview values={heroValues} imageUrl={imageUrl} schoolName={effective("school.name")} videoUrl={videoUrl} />}
            {g.custom === "ai-budget" && <AiBudgetOverview values={budgetValues} />}
            {rows(g.keys)}
          </div>
        )}
      </div>
    );
  }

  const searching = query.trim() !== "";
  const results = searching ? searchKeys(tabs, query, (k) => `${byKey.get(k)?.label ?? ""} ${byKey.get(k)?.description ?? ""}`) : [];

  return (
    <DataState loading={!settings} error={loadError} onRetry={() => (setLoadError(null), fetchAll())} hasData={!!settings}>
      <div className="space-y-4">
        {!canEdit && <Alert tone="info">Bạn chỉ có quyền xem. Chỉ quản trị hệ thống mới sửa được cấu hình.</Alert>}
        <div className="grid items-start gap-4 md:grid-cols-[12.5rem_minmax(0,1fr)] md:gap-8">
          <div className="min-w-0 space-y-3 md:sticky md:top-20">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                type="search"
                dense
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm cấu hình…"
                aria-label="Tìm cấu hình"
                className="w-full pl-9"
              />
            </div>
            <nav ref={nav} aria-label="Mục cấu hình" className="relative -mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] md:flex-col md:overflow-visible">
              {tabs.map((t) => {
                const active = !searching && t.id === tab.id;
                const changed = countChanged(tabKeys(t));
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => selectTab(t.id)}
                    className={cn(
                      "flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-left text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                      active ? "bg-primary-soft text-primary" : "text-foreground hover:bg-surface-muted",
                    )}
                  >
                    {t.label}
                    {changed > 0 && <ChangedDot label={`${changed} thay đổi chưa lưu`} count={changed} />}
                  </button>
                );
              })}
            </nav>
          </div>

          <form onSubmit={onSubmit} className="min-w-0 max-w-3xl space-y-4">
            {searching ? (
              results.length === 0 ? (
                <EmptyState title="Không tìm thấy cấu hình nào">Thử từ khác, ví dụ “email”, “chi phí”, “banner”.</EmptyState>
              ) : (
                results.map((r) => (
                  <section key={r.title} className="space-y-1">
                    <h2 className="text-sm font-semibold text-muted">{r.title}</h2>
                    <div>{r.keys.map((k) => field(k))}</div>
                  </section>
                ))
              )
            ) : (
              <section className="space-y-3" aria-labelledby="muc-cau-hinh">
                <h2 id="muc-cau-hinh" className="text-lg font-semibold text-navy">
                  {tab.label}
                </h2>
                <div>{rows(tab.main)}</div>
                {tab.id === "tro-ly-ai" && budget.over && (
                  <Alert tone="warning">
                    Tổng trần chi phí {budget.monthText}/30 ngày vượt ngân sách tháng {budget.budgetText}. Xem “Tổng quan chi phí” bên dưới.
                  </Alert>
                )}
                {tab.groups.length > 0 && <div className="space-y-2">{tab.groups.map(group)}</div>}
                {tab.id === "he-thong" && (
                  <p className="text-sm text-muted">API key, token và các bí mật khác không lưu ở đây mà nằm trong file .env của máy chủ.</p>
                )}
              </section>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            {canEdit && (
              // Chừa chỗ bên phải cho bong bóng Trợ lý AI (nổi ở góc) trên màn hình vừa.
              <FormActions className="md:pr-36 min-[1700px]:pr-3">
                <span aria-live="polite" className="mr-auto text-sm text-muted">
                  {changedKeys.length > 0 ? `${changedKeys.length} thay đổi chưa lưu` : "Chưa có thay đổi"}
                </span>
                {changedKeys.length > 0 && (
                  <Button variant="secondary" onClick={discard} disabled={pending}>
                    Bỏ thay đổi
                  </Button>
                )}
                <Button type="submit" loading={pending} disabled={changedKeys.length === 0}>
                  Lưu cấu hình
                </Button>
              </FormActions>
            )}
          </form>
        </div>
      </div>
    </DataState>
  );
}
