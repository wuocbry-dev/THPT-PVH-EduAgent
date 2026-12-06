"use client";

import {
  nextOccurrence,
  OCCASION_CATEGORIES,
  OCCASION_CATEGORY_NAMES,
  OCCASION_TONE_NAMES,
  SOCIAL_MOTIF_INFO,
  SOCIAL_MOTIFS,
  SOCIAL_OCCASION_NOTE_MAX,
  SOCIAL_OCCASION_TITLE_MAX,
  type BuiltinOccasionStateDto,
  type CustomOccasionDto,
  type OccasionTone,
  type SocialMotif,
} from "@pvh/shared";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { formatDate, vnToday } from "@/shared/lib/format";
import { errorText } from "@/shared/lib/use-data";
import { Alert, Badge, Button, Checkbox, DateInput, Dialog, EmptyState, Field, Input, Section, Select, Switch, Textarea, useConfirm, useToast } from "@/shared/ui";
import { createOccasion, deleteOccasion, toggleBuiltinOccasion, updateOccasion, type CustomOccasionInput } from "../api/social-api";

const pad = (n: number) => String(n).padStart(2, "0");
const ruleOfCustom = (c: Pick<CustomOccasionDto, "calendar" | "month" | "day" | "year">) =>
  `${c.calendar === "LUNAR" ? `${c.day}/${c.month} âm lịch` : `${pad(c.day)}/${pad(c.month)}`}${c.year ? ` (chỉ năm ${c.year})` : " (hằng năm)"}`;

// Tab "Dịp của trường": bật/tắt dịp có sẵn (không sửa ngày), thêm/sửa/xoá dịp riêng của trường.
export function OccasionManager({ builtin, custom, onChanged }: { builtin: BuiltinOccasionStateDto[]; custom: CustomOccasionDto[]; onChanged: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState<CustomOccasionDto | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(o: BuiltinOccasionStateDto, enabled: boolean) {
    setBusy(o.key);
    try {
      await toggleBuiltinOccasion(o.key, enabled);
      toast.success(enabled ? `Đã bật “${o.name}”.` : `Đã tắt “${o.name}”: không hiện trên lịch, không soạn nháp, không nhắc.`);
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove(c: CustomOccasionDto) {
    const ok = await confirm({
      title: "Xoá dịp riêng?",
      message: `Xoá “${c.title}”. Nháp soạn sẵn của dịp này bị xoá theo; bài mạng xã hội đã tạo vẫn giữ (không còn gắn với dịp).`,
      confirmLabel: "Xoá dịp",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(c.id);
    try {
      await deleteOccasion(c.id);
      toast.success("Đã xoá dịp.");
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-8">
      <Section
        title="Dịp riêng của trường"
        description="Ngày truyền thống, kỳ thi, lễ khai giảng năm có ngày khác 5/9… Dịp có ngày đổi theo năm (kỳ thi, lịch của Sở) thì thêm một lần cho đúng năm."
        actions={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-4" /> Thêm dịp
          </Button>
        }
      >
        {custom.length === 0 ? (
          <EmptyState title="Chưa có dịp riêng">Bấm “Thêm dịp” để thêm ngày truyền thống của trường hoặc một kỳ thi sắp tới.</EmptyState>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {custom.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {c.title} {!c.enabled && <Badge tone="warning">Đang tắt</Badge>}
                  </p>
                  <p className="text-xs text-muted">
                    {ruleOfCustom(c)} · {OCCASION_TONE_NAMES[c.tone]} · hoạ tiết {SOCIAL_MOTIF_INFO[c.motif].name}
                    {c.nextDate ? ` · lần tới ${formatDate(c.nextDate)}` : " · đã qua"}
                  </p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setEditing(c)} aria-label={`Sửa ${c.title}`}>
                  <Pencil aria-hidden className="size-4" /> Sửa
                </Button>
                <Button size="sm" variant="ghost" onClick={() => remove(c)} disabled={busy === c.id} aria-label={`Xoá ${c.title}`}>
                  <Trash2 aria-hidden className="size-4" /> Xoá
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Dịp có sẵn" description="Ngày do hệ thống tính (âm lịch đổi sang dương lịch theo múi giờ Việt Nam). Chỉ bật/tắt, không sửa ngày.">
        <div className="space-y-6">
          {OCCASION_CATEGORIES.map((cat) => {
            const list = builtin.filter((b) => b.category === cat);
            if (!list.length) return null;
            return (
              <div key={cat} className="space-y-2">
                <h3 className="text-sm font-semibold">{OCCASION_CATEGORY_NAMES[cat]}</h3>
                <ul className="divide-y divide-border rounded-2xl border border-border">
                  {list.map((o) => (
                    <li key={o.key} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {o.name} {o.tone === "solemn" && <Badge tone="neutral">Trang trọng</Badge>}
                        </p>
                        <p className="text-xs text-muted">
                          {o.rule}
                          {o.nextDate ? ` · lần tới ${formatDate(o.nextDate)}` : ""}
                          {o.note ? ` · ${o.note}` : ""}
                        </p>
                      </div>
                      <Switch checked={o.enabled} disabled={busy === o.key} onChange={(e) => toggle(o, e.target.checked)} aria-label={`${o.enabled ? "Tắt" : "Bật"} ${o.name}`} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </Section>

      {editing && (
        <OccasionForm
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

type FormErrors = Partial<Record<"title" | "day" | "month" | "year" | "motif" | "note", string>>;

function OccasionForm({ initial, onClose, onSaved }: { initial: CustomOccasionDto | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const today = vnToday();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [calendar, setCalendar] = useState<"SOLAR" | "LUNAR">(initial?.calendar ?? "SOLAR");
  const [repeat, setRepeat] = useState(initial ? initial.year === null : true);
  // Dương lịch: một ngày đầy đủ (DateInput); âm lịch: tháng/ngày (+ năm âm lịch khi chỉ một lần).
  const [solarDate, setSolarDate] = useState(initial?.calendar === "SOLAR" ? `${initial.year ?? today.slice(0, 4)}-${pad(initial.month)}-${pad(initial.day)}` : "");
  const [lunarMonth, setLunarMonth] = useState(initial?.calendar === "LUNAR" ? String(initial.month) : "");
  const [lunarDay, setLunarDay] = useState(initial?.calendar === "LUNAR" ? String(initial.day) : "");
  const [lunarYear, setLunarYear] = useState(initial?.calendar === "LUNAR" && initial.year ? String(initial.year) : today.slice(0, 4));
  const [tone, setTone] = useState<OccasionTone>(initial?.tone ?? "celebrate");
  const [motif, setMotif] = useState<SocialMotif>(initial?.motif ?? "generic");
  const [note, setNote] = useState(initial?.note ?? "");
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const motifs = SOCIAL_MOTIFS.filter((m) => tone === "celebrate" || SOCIAL_MOTIF_INFO[m].solemn);

  function body(): CustomOccasionInput | null {
    if (calendar === "SOLAR") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(solarDate)) {
        setErrors({ day: "Chọn ngày" });
        return null;
      }
      const [y, m, d] = solarDate.split("-").map(Number) as [number, number, number];
      return { title, calendar, month: m, day: d, year: repeat ? null : y, tone, motif, note: note.trim() || null, enabled };
    }
    const m = Number(lunarMonth);
    const d = Number(lunarDay);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      setErrors({ month: "Tháng âm lịch 1–12" });
      return null;
    }
    if (!Number.isInteger(d) || d < 1 || d > 30) {
      setErrors({ day: "Ngày âm lịch 1–30" });
      return null;
    }
    return { title, calendar, month: m, day: d, year: repeat ? null : Number(lunarYear), tone, motif, note: note.trim() || null, enabled };
  }

  // "Năm nay rơi vào …": tính ngay ở trình duyệt bằng đúng hàm của hệ thống.
  let preview: string | null = null;
  if (calendar === "LUNAR") {
    const m = Number(lunarMonth);
    const d = Number(lunarDay);
    const y = repeat ? null : Number(lunarYear);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 30 && (y === null || (y >= 1901 && y <= 2099))) {
      try {
        const next = nextOccurrence({ id: "0", title: "x", calendar: "LUNAR", month: m, day: d, year: y, tone, motif, enabled: true }, today);
        preview = next ? `Lần tới rơi vào ${formatDate(next.date)} (dương lịch).` : "Ngày này đã qua.";
      } catch {
        preview = null;
      }
    }
  }

  async function submit() {
    setErrors({});
    setFormError(null);
    const b = body();
    if (!b) return;
    setBusy(true);
    try {
      if (initial) await updateOccasion(initial.id, b);
      else await createOccasion(b);
      toast.success(initial ? "Đã lưu dịp." : "Đã thêm dịp.");
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        const f: FormErrors = {};
        for (const k of ["title", "day", "month", "year", "motif", "note"] as const) if (err.fields[k]?.[0]) f[k] = err.fields[k][0];
        setErrors(f);
        if (!Object.keys(f).length) setFormError(errorText(err));
      } else setFormError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={initial ? "Sửa dịp riêng" : "Thêm dịp riêng"}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Huỷ
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? "Đang lưu…" : "Lưu"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Tên dịp" required error={errors.title} hint={`${title.length}/${SOCIAL_OCCASION_TITLE_MAX}`}>
          {(p) => <Input {...p} value={title} maxLength={SOCIAL_OCCASION_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <Field label="Loại lịch">
          {(p) => (
            <Select {...p} value={calendar} onChange={(e) => setCalendar(e.target.value as "SOLAR" | "LUNAR")}>
              <option value="SOLAR">Dương lịch</option>
              <option value="LUNAR">Âm lịch</option>
            </Select>
          )}
        </Field>
        <Checkbox label="Lặp lại hằng năm" description="Bỏ chọn nếu dịp chỉ diễn ra một lần (vd. kỳ thi tốt nghiệp năm nay)." checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
        {calendar === "SOLAR" ? (
          <Field label={repeat ? "Ngày (năm không quan trọng khi lặp hằng năm)" : "Ngày"} required error={errors.day}>
            {(p) => <DateInput {...p} value={solarDate} onValueChange={setSolarDate} />}
          </Field>
        ) : (
          <div className="space-y-2">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Tháng âm lịch" required error={errors.month}>
                {(p) => <Input {...p} type="number" inputMode="numeric" min={1} max={12} value={lunarMonth} onChange={(e) => setLunarMonth(e.target.value)} />}
              </Field>
              <Field label="Ngày âm lịch" required error={errors.day}>
                {(p) => <Input {...p} type="number" inputMode="numeric" min={1} max={30} value={lunarDay} onChange={(e) => setLunarDay(e.target.value)} />}
              </Field>
              {!repeat && (
                <Field label="Năm âm lịch" error={errors.year}>
                  {(p) => <Input {...p} type="number" inputMode="numeric" min={1901} max={2099} value={lunarYear} onChange={(e) => setLunarYear(e.target.value)} />}
                </Field>
              )}
            </div>
            <p className="text-sm text-muted" aria-live="polite">
              {preview ?? "Nhập tháng và ngày âm lịch để xem ngày dương lịch."} Tháng nhuận dùng tháng thường; ngày 30 của tháng thiếu lấy ngày cuối tháng.
            </p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Giọng của dịp" hint="Trang trọng: không emoji, không “chúc mừng”, ảnh trang nhã.">
            {(p) => (
              <Select
                {...p}
                value={tone}
                onChange={(e) => {
                  const t = e.target.value as OccasionTone;
                  setTone(t);
                  if (t === "solemn" && !SOCIAL_MOTIF_INFO[motif].solemn) setMotif("generic");
                }}
              >
                <option value="celebrate">{OCCASION_TONE_NAMES.celebrate}</option>
                <option value="solemn">{OCCASION_TONE_NAMES.solemn}</option>
              </Select>
            )}
          </Field>
          <Field label="Hoạ tiết trên ảnh" error={errors.motif}>
            {(p) => (
              <Select {...p} value={motif} onChange={(e) => setMotif(e.target.value as SocialMotif)}>
                {motifs.map((m) => (
                  <option key={m} value={m}>
                    {SOCIAL_MOTIF_INFO[m].name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Ghi chú cho AI (tuỳ chọn)" error={errors.note} hint={`${note.length}/${SOCIAL_OCCASION_NOTE_MAX}`}>
          {(p) => <Textarea {...p} rows={3} value={note} maxLength={SOCIAL_OCCASION_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <Checkbox label="Đang bật (hiện trên lịch, soạn nháp, nhắc trước)" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {formError && <Alert tone="danger">{formError}</Alert>}
      </div>
    </Dialog>
  );
}
