"use client";

import { SCHOOL_PROFILE_LIMITS, SCHOOL_PROFILE_NOTE, type SchoolProfileDto } from "@pvh/shared";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { formatDateTime, vnToday } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Button, DataState, Field, FormActions, Input, Tabs, Textarea, useToast } from "@/shared/ui";
import { getSchoolProfile, getSocialCalendar, saveSchoolProfile } from "../api/social-api";
import { OccasionCalendar } from "./occasion-calendar";
import { OccasionManager } from "./occasion-manager";

const TABS = [
  { id: "lich", label: "Lịch tháng" },
  { id: "dip", label: "Dịp của trường" },
  { id: "ho-so", label: "Hồ sơ trường" },
] as const;
type TabId = (typeof TABS)[number]["id"];

// Trang /…/lich-noi-dung: 3 thẻ (?the=lich|dip|ho-so), ?ngay=YYYY-MM-DD mở sẵn dịp của ngày đó (liên kết trong tin nhắc).
// Đọc searchParams nên phải nằm trong <Suspense>.
export function SocialCalendarPage() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const fromParam = params.get("the");
  const tab: TabId = TABS.some((t) => t.id === fromParam) ? (fromParam as TabId) : "lich";
  const setTab = (id: TabId) => router.replace(`${pathname}?the=${id}`, { scroll: false });

  return (
    <Tabs label="Lịch nội dung" items={TABS.map((t) => ({ id: t.id, label: t.label }))} value={tab} onChange={setTab}>
      {tab === "lich" && <OccasionCalendar initialDate={params.get("ngay")} />}
      {tab === "dip" && <OccasionsTab />}
      {tab === "ho-so" && <SchoolProfileForm />}
    </Tabs>
  );
}

function OccasionsTab() {
  const today = vnToday();
  // Chỉ cần danh sách dịp (có sẵn + riêng): khoảng ngày ngắn nhất.
  const { data, error, reload } = useData(getSocialCalendar, { from: today, to: today, all: true });
  return (
    <DataState loading={!data && !error} error={error} onRetry={reload}>
      {data && <OccasionManager builtin={data.builtin} custom={data.custom} onChanged={reload} />}
    </DataState>
  );
}

const loadProfile = () => getSchoolProfile();

function SchoolProfileForm() {
  const { data, error, reload } = useData(loadProfile, "profile");
  return (
    <DataState loading={!data && !error} error={error} onRetry={reload}>
      {data && <ProfileEditor key={data.updatedAt ?? "new"} profile={data} onSaved={reload} />}
    </DataState>
  );
}

type ProfileErrors = Partial<Record<"foundedYear" | "motto" | "traditions" | "achievements" | "voice", string>>;

function ProfileEditor({ profile, onSaved }: { profile: SchoolProfileDto; onSaved: () => void }) {
  const toast = useToast();
  const [foundedYear, setFoundedYear] = useState(profile.foundedYear ? String(profile.foundedYear) : "");
  const [motto, setMotto] = useState(profile.motto ?? "");
  const [traditions, setTraditions] = useState(profile.traditions ?? "");
  const [achievements, setAchievements] = useState(profile.achievements ?? "");
  const [voice, setVoice] = useState(profile.voice ?? "");
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = (v: string, max: number) => `${v.length}/${max}`;

  async function submit() {
    setErrors({});
    setFormError(null);
    const year = foundedYear.trim() ? Number(foundedYear) : null;
    if (year !== null && (!Number.isInteger(year) || year < 1800 || year > 2100)) return setErrors({ foundedYear: "Năm thành lập không hợp lệ" });
    setBusy(true);
    try {
      await saveSchoolProfile({ foundedYear: year, motto: motto || null, traditions: traditions || null, achievements: achievements || null, voice: voice || null });
      toast.success("Đã lưu hồ sơ trường.");
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        const f: ProfileErrors = {};
        for (const k of ["foundedYear", "motto", "traditions", "achievements", "voice"] as const) if (err.fields[k]?.[0]) f[k] = err.fields[k][0];
        setErrors(f);
        if (!Object.keys(f).length) setFormError(errorText(err));
      } else setFormError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      <Alert tone="info">{SCHOOL_PROFILE_NOTE}</Alert>
      <Field label="Năm thành lập" error={errors.foundedYear}>
        {(p) => <Input {...p} type="number" inputMode="numeric" min={1800} max={2100} value={foundedYear} onChange={(e) => setFoundedYear(e.target.value)} className="w-40" />}
      </Field>
      <Field label="Khẩu hiệu" error={errors.motto} hint={count(motto, SCHOOL_PROFILE_LIMITS.motto)}>
        {(p) => <Input {...p} value={motto} maxLength={SCHOOL_PROFILE_LIMITS.motto} onChange={(e) => setMotto(e.target.value)} />}
      </Field>
      <Field label="Truyền thống" error={errors.traditions} hint={count(traditions, SCHOOL_PROFILE_LIMITS.traditions)}>
        {(p) => <Textarea {...p} rows={4} value={traditions} maxLength={SCHOOL_PROFILE_LIMITS.traditions} onChange={(e) => setTraditions(e.target.value)} />}
      </Field>
      <Field label="Thành tích nổi bật" error={errors.achievements} hint={count(achievements, SCHOOL_PROFILE_LIMITS.achievements)}>
        {(p) => <Textarea {...p} rows={4} value={achievements} maxLength={SCHOOL_PROFILE_LIMITS.achievements} onChange={(e) => setAchievements(e.target.value)} />}
      </Field>
      <Field label="Giọng văn mong muốn" error={errors.voice} hint={count(voice, SCHOOL_PROFILE_LIMITS.voice)}>
        {(p) => <Textarea {...p} rows={2} value={voice} maxLength={SCHOOL_PROFILE_LIMITS.voice} placeholder="Vd. ấm áp, gần gũi với học sinh và phụ huynh" onChange={(e) => setVoice(e.target.value)} />}
      </Field>
      {profile.updatedAt && (
        <p className="text-xs text-muted">
          Cập nhật lần cuối {formatDateTime(profile.updatedAt)}
          {profile.updatedByName ? ` bởi ${profile.updatedByName}` : ""}.
        </p>
      )}
      {formError && <Alert tone="danger">{formError}</Alert>}
      <FormActions>
        <Button onClick={submit} disabled={busy}>
          {busy ? "Đang lưu…" : "Lưu hồ sơ"}
        </Button>
      </FormActions>
    </div>
  );
}
