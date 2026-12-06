"use client";

import {
  addIsoDays,
  OCCASION_TONE_NAMES,
  SOCIAL_CHANNEL_NAMES,
  SOCIAL_SUGGESTION_STAGE_NAMES,
  type OccasionOccurrence,
  type SocialCalendarDto,
  type SocialCalendarPostDto,
  type SocialSuggestionDto,
} from "@pvh/shared";
import { ChevronLeft, ChevronRight, Moon, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { formatDate, formatDateTime, formatTime, vnToday } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { Alert, Badge, Button, cn, DataState, Dialog, EmptyState, Switch, useConfirm, useToast } from "@/shared/ui";
import { dismissOccasion, getSocialCalendar, prepareOccasionPost } from "../api/social-api";
import { SocialStatusBadge } from "./social-status";

const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const day = (iso: string) => Number(iso.slice(8, 10));
const monthOf = (iso: string) => iso.slice(0, 7);
const monthTitle = (ym: string) => `Tháng ${Number(ym.slice(5, 7))}/${ym.slice(0, 4)}`;
const shiftMonth = (ym: string, delta: number) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};
// Lưới T2 → CN, 6 tuần (42 ngày) bắt đầu từ thứ Hai trước (hoặc đúng) ngày 1.
function gridOf(ym: string): string[] {
  const first = `${ym}-01`;
  const weekday = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = thứ Hai
  const start = addIsoDays(first, -weekday);
  return Array.from({ length: 42 }, (_, i) => addIsoDays(start, i));
}

type DayItems = { occasions: OccasionOccurrence[]; posts: SocialCalendarPostDto[]; ready: SocialSuggestionDto[] };

function indexByDay(data: SocialCalendarDto): Map<string, DayItems> {
  const map = new Map<string, DayItems>();
  const at = (d: string) => map.get(d) ?? (map.set(d, { occasions: [], posts: [], ready: [] }), map.get(d)!);
  for (const o of data.occasions) at(o.date).occasions.push(o);
  for (const p of data.posts) {
    const d = p.publishAt ? new Date(new Date(p.publishAt).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : p.occasionDate;
    if (d) at(d).posts.push(p);
  }
  for (const s of data.suggestions) if (s.status === "READY") at(s.occursOn).ready.push(s);
  return map;
}

const channelShort = (p: SocialCalendarPostDto) => p.channels.map((c) => (c === "FACEBOOK" ? "FB" : "Zalo")).join("+");

// Tab "Lịch tháng": lưới tháng T2→CN (điện thoại: danh sách theo ngày) gồm dịp (nhãn âm lịch nhỏ), bài đã hẹn/đã đăng, chấm
// nháp sẵn có. Bấm dịp → hộp chi tiết với "Chuẩn bị bài" / "Dùng nháp này" / "Bỏ qua dịp này năm nay".
export function OccasionCalendar({ initialDate }: { initialDate: string | null }) {
  const today = vnToday();
  const [month, setMonth] = useState(monthOf(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today));
  const [all, setAll] = useState(false);
  const grid = useMemo(() => gridOf(month), [month]);
  const { data, error, reload } = useData(getSocialCalendar, { from: grid[0]!, to: grid[41]!, all });
  const byDay = useMemo(() => (data ? indexByDay(data) : new Map<string, DayItems>()), [data]);
  const [open, setOpen] = useState<OccasionOccurrence | null>(null);
  const [opened, setOpened] = useState(false);

  // Mở sẵn dịp của ngày trong liên kết nhắc (?ngay=YYYY-MM-DD), một lần.
  if (!opened && data && initialDate) {
    const first = byDay.get(initialDate)?.occasions[0];
    setOpened(true);
    if (first) setOpen(first);
  }

  const inMonth = grid.filter((d) => monthOf(d) === month && ((byDay.get(d)?.occasions.length ?? 0) > 0 || (byDay.get(d)?.posts.length ?? 0) > 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" iconOnly aria-label="Tháng trước" onClick={() => setMonth((m) => shiftMonth(m, -1))}>
            <ChevronLeft aria-hidden className="size-4" />
          </Button>
          <h2 className="min-w-36 text-center text-lg font-semibold tabular-nums">{monthTitle(month)}</h2>
          <Button variant="secondary" size="sm" iconOnly aria-label="Tháng sau" onClick={() => setMonth((m) => shiftMonth(m, 1))}>
            <ChevronRight aria-hidden className="size-4" />
          </Button>
          {month !== monthOf(today) && (
            <Button variant="ghost" size="sm" onClick={() => setMonth(monthOf(today))}>
              Hôm nay
            </Button>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={all} onChange={(e) => setAll(e.target.checked)} aria-label="Hiện cả dịp đang tắt" />
          Hiện cả dịp đang tắt
        </label>
      </div>

      <DataState loading={!data && !error} error={error} onRetry={reload}>
        {data && (
          <>
            {/* Máy tính, máy tính bảng: lưới tháng */}
            <div className="hidden overflow-hidden rounded-2xl border border-border md:block">
              <div className="grid grid-cols-7 border-b border-border bg-surface-muted text-center text-xs font-medium text-muted">
                {WEEKDAYS.map((w) => (
                  <div key={w} className="py-2">
                    {w}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {grid.map((d) => {
                  const items = byDay.get(d);
                  const outside = monthOf(d) !== month;
                  return (
                    <div key={d} className={cn("min-h-28 border-b border-r border-border p-1.5 text-sm [&:nth-child(7n)]:border-r-0", outside && "bg-surface-muted/50 text-muted")}>
                      <div className="mb-1 flex items-center justify-between">
                        <span className={cn("grid size-6 place-items-center rounded-full text-xs tabular-nums", d === today && "bg-primary font-semibold text-primary-foreground")}>{day(d)}</span>
                        {(items?.ready.length ?? 0) > 0 && <span className="size-2 rounded-full bg-accent" title="Có nháp soạn sẵn" aria-label="Có nháp soạn sẵn" />}
                      </div>
                      <ul className="space-y-1">
                        {items?.occasions.map((o) => (
                          <li key={o.key}>
                            <button
                              type="button"
                              onClick={() => setOpen(o)}
                              className={cn(
                                "w-full rounded-lg px-1.5 py-1 text-left text-xs leading-tight transition-colors duration-150 hover:bg-primary-soft",
                                o.enabled ? "bg-primary-soft/60 text-foreground" : "border border-dashed border-border text-muted",
                              )}
                            >
                              <span className="line-clamp-2 font-medium">{o.name}</span>
                              {o.lunarLabel && <span className="mt-0.5 block text-[11px] text-muted">{o.lunarLabel}</span>}
                            </button>
                          </li>
                        ))}
                        {items?.posts.map((p) => (
                          <li key={p.id}>
                            <PostChip post={p} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Điện thoại: danh sách theo ngày */}
            <div className="md:hidden">
              {inMonth.length === 0 ? (
                <EmptyState title="Tháng này chưa có dịp hay bài nào">Chuyển tháng khác, bật “Hiện cả dịp đang tắt”, hoặc thêm dịp riêng ở thẻ “Dịp của trường”.</EmptyState>
              ) : (
                <ol className="space-y-3">
                  {inMonth.map((d) => {
                    const items = byDay.get(d)!;
                    return (
                      <li key={d} className="rounded-2xl border border-border p-3">
                        <p className={cn("mb-2 text-sm font-semibold", d === today && "text-primary")}>
                          {formatDate(d)}
                          {d === today && " · Hôm nay"}
                        </p>
                        <ul className="space-y-2">
                          {items.occasions.map((o) => (
                            <li key={o.key}>
                              <button type="button" onClick={() => setOpen(o)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-primary-soft/60 px-3 py-2 text-left text-sm">
                                <span>
                                  <span className="font-medium">{o.name}</span>
                                  {o.lunarLabel && <span className="block text-xs text-muted">{o.lunarLabel}</span>}
                                </span>
                                {items.ready.some((s) => s.occasionKey === o.key) && <Badge tone="primary">Có nháp</Badge>}
                              </button>
                            </li>
                          ))}
                          {items.posts.map((p) => (
                            <li key={p.id}>
                              <PostChip post={p} />
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-accent" aria-hidden /> Có nháp soạn sẵn
              </span>
              <span className="flex items-center gap-1.5">
                <Moon aria-hidden className="size-3.5" /> Dịp âm lịch hiện kèm ngày âm (do hệ thống tính)
              </span>
            </p>
          </>
        )}
      </DataState>

      {data && open && (
        <OccasionDialog
          occurrence={open}
          suggestions={data.suggestions.filter((s) => s.occasionKey === open.key && s.occursOn === open.date)}
          posts={data.posts.filter((p) => p.occasionKey === open.key && p.occasionDate === open.date)}
          onClose={() => setOpen(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}

function PostChip({ post }: { post: SocialCalendarPostDto }) {
  const base = usePortalBase();
  return (
    <Link href={`${base}/mang-xa-hoi/${post.id}`} className="block rounded-lg border border-border px-1.5 py-1 text-xs leading-tight hover:bg-surface-muted">
      <span className="font-medium">{channelShort(post)}</span>
      {post.publishAt && <span className="text-muted"> · {formatTime(post.publishAt)}</span>}
      <span className="line-clamp-1 text-muted">{post.title}</span>
    </Link>
  );
}

const refOf = (o: OccasionOccurrence) => ({ occasionKey: o.custom ? null : o.key, customId: o.customId, occursOn: o.date });

function OccasionDialog({
  occurrence,
  suggestions,
  posts,
  onClose,
  onChanged,
}: {
  occurrence: OccasionOccurrence;
  suggestions: SocialSuggestionDto[];
  posts: SocialCalendarPostDto[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const base = usePortalBase();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = suggestions.filter((s) => s.status === "READY");
  const failed = suggestions.find((s) => s.status === "FAILED");
  const dismissed = suggestions.length > 0 && suggestions.every((s) => s.status === "DISMISSED");
  const past = occurrence.date < vnToday();

  async function prepare(suggestionId: string | null) {
    setBusy(suggestionId ?? "new");
    setError(null);
    try {
      const r = await prepareOccasionPost({ ...refOf(occurrence), suggestionId });
      toast.success(r.fromSuggestion ? "Đã tạo bài nháp từ nháp soạn sẵn. Đọc lại, chọn ảnh rồi hẹn giờ." : "AI đã soạn bài nháp. Đọc lại, chọn ảnh rồi hẹn giờ.");
      router.push(`${base}/mang-xa-hoi/${r.socialPostId}`);
    } catch (err) {
      setError(errorText(err));
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  async function dismiss() {
    const ok = await confirm({
      title: "Bỏ qua dịp này năm nay?",
      message: `Hệ thống sẽ không soạn nháp và không nhắc “${occurrence.name}” (${formatDate(occurrence.date)}). Năm sau vẫn nhắc như thường. Bài đã tạo (nếu có) giữ nguyên.`,
      confirmLabel: "Bỏ qua năm nay",
    });
    if (!ok) return;
    setBusy("dismiss");
    try {
      await dismissOccasion(refOf(occurrence));
      toast.success("Đã bỏ qua dịp này năm nay.");
      onChanged();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={occurrence.name}
      description={
        <span className="flex flex-wrap items-center gap-2">
          <span>{formatDate(occurrence.date)}</span>
          {occurrence.lunarLabel && <span>· {occurrence.lunarLabel}</span>}
          <Badge tone={occurrence.tone === "solemn" ? "neutral" : "primary"}>{OCCASION_TONE_NAMES[occurrence.tone]}</Badge>
          {!occurrence.enabled && <Badge tone="warning">Đang tắt</Badge>}
          {occurrence.custom && <Badge tone="neutral">Dịp riêng của trường</Badge>}
        </span>
      }
      footer={
        <div className="flex w-full flex-wrap justify-end gap-2">
          {!dismissed && !past && (
            <Button variant="ghost" onClick={dismiss} disabled={busy !== null}>
              Bỏ qua dịp này năm nay
            </Button>
          )}
          <Button onClick={() => prepare(null)} disabled={busy !== null}>
            <Sparkles aria-hidden className="size-4" /> {busy === "new" ? "Đang chuẩn bị…" : ready.length ? "Chuẩn bị bài (dùng nháp mới nhất)" : "Chuẩn bị bài"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        {occurrence.note && <p className="text-muted">{occurrence.note}</p>}
        {occurrence.tone === "solemn" && <Alert tone="info">Dịp trang trọng: bài không dùng emoji, không dùng chữ “chúc mừng”; ảnh chỉ dùng hoạ tiết trang nhã.</Alert>}
        <section className="space-y-2">
          <h3 className="font-semibold">Nháp soạn sẵn</h3>
          {ready.length === 0 && !failed && <p className="text-muted">Chưa có nháp. Hệ thống tự soạn trước dịp 7 ngày và 1 ngày; hoặc bấm “Chuẩn bị bài” để AI viết ngay.</p>}
          {failed && ready.length === 0 && <p className="text-warning">{failed.failReason ?? "Chưa soạn được nháp"} – bấm “Chuẩn bị bài” để thử lại.</p>}
          {dismissed && <p className="text-muted">Dịp này đã được bỏ qua năm nay.</p>}
          {ready.map((s) => (
            <article key={s.id} className="space-y-2 rounded-xl border border-border p-3">
              <p className="text-xs text-muted">
                {SOCIAL_SUGGESTION_STAGE_NAMES[s.stage]} · {s.cards} phương án ảnh
              </p>
              {s.facebookText && <p className="whitespace-pre-line">{s.facebookText}</p>}
              {!s.facebookText && s.zaloText && <p className="whitespace-pre-line">{s.zaloText}</p>}
              <Button size="sm" variant="secondary" onClick={() => prepare(s.id)} disabled={busy !== null}>
                {busy === s.id ? "Đang tạo bài…" : "Dùng nháp này"}
              </Button>
            </article>
          ))}
          <p className="text-xs text-muted">Nháp chỉ là nháp: bài được tạo ở trạng thái Nháp, chưa hẹn giờ, chưa đăng.</p>
        </section>
        {posts.length > 0 && (
          <section className="space-y-2">
            <h3 className="font-semibold">Bài đã có cho dịp này</h3>
            <ul className="space-y-1">
              {posts.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2">
                  <Link href={`${base}/mang-xa-hoi/${p.id}`} className="text-primary underline">
                    {p.title}
                  </Link>
                  <SocialStatusBadge status={p.status} />
                  <span className="text-xs text-muted">
                    {p.channels.map((c) => SOCIAL_CHANNEL_NAMES[c]).join(", ")}
                    {p.publishAt ? ` · ${formatDateTime(p.publishAt)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}
