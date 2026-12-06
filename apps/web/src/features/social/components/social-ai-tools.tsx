"use client";

import {
  addIsoDays,
  SOCIAL_AI_MODE_NAMES,
  SOCIAL_CARD_TEMPLATE_INFO,
  SOCIAL_MOTIF_INFO,
  SOCIAL_VARIANT_LENGTH_NAMES,
  type OccasionOccurrence,
  type SocialAiMode,
  type SocialCardSpec,
  type SocialTextVariant,
} from "@pvh/shared";
import { Undo2 } from "lucide-react";
import { formatDate, vnToday } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { Button, cn, Field, Select } from "@/shared/ui";
import { getSocialCalendar } from "../api/social-api";

// ── 3 phương án chữ ──

export function TextVariants({ variants, onPick, onClose }: { variants: SocialTextVariant[]; onPick: (v: SocialTextVariant) => void; onClose: () => void }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">AI đề xuất {variants.length} phương án – chọn một để đưa vào ô, rồi đọc lại và sửa.</p>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Đóng
        </Button>
      </div>
      <div className="flex snap-x gap-3 overflow-x-auto pb-1 md:grid md:grid-cols-3 md:overflow-visible">
        {variants.map((v, i) => {
          const text = v.facebookText ?? v.zaloText ?? "";
          return (
            <article key={i} className="flex w-72 shrink-0 snap-start flex-col gap-2 rounded-2xl border border-border p-3 text-sm md:w-auto">
              <p className="flex items-center justify-between text-xs text-muted">
                <span className="font-semibold text-foreground">{v.length ? SOCIAL_VARIANT_LENGTH_NAMES[v.length] : `Phương án ${i + 1}`}</span>
                <span className="tabular-nums">{text.length} ký tự</span>
              </p>
              <p className="line-clamp-[10] flex-1 whitespace-pre-line">{text}</p>
              <Button size="sm" variant="secondary" onClick={() => onPick(v)}>
                Dùng phương án này
              </Button>
            </article>
          );
        })}
      </div>
    </div>
  );
}

// ── Sửa nhanh + hoàn tác ──

const QUICK: Exclude<SocialAiMode, "variants">[] = ["shorter", "formal", "friendly", "emoji_more", "emoji_none"];

export function QuickEdits({ solemn, busy, canUndo, onEdit, onUndo }: { solemn: boolean; busy: SocialAiMode | null; canUndo: boolean; onEdit: (m: Exclude<SocialAiMode, "variants">) => void; onUndo: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Sửa nhanh bằng AI">
      <span className="text-xs text-muted">Sửa nhanh:</span>
      {QUICK.filter((m) => !(solemn && m === "emoji_more")).map((m) => (
        <Button key={m} size="sm" variant="secondary" disabled={busy !== null} onClick={() => onEdit(m)}>
          {busy === m ? "Đang sửa…" : SOCIAL_AI_MODE_NAMES[m]}
        </Button>
      ))}
      {canUndo && (
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={onUndo}>
          <Undo2 aria-hidden className="size-4" /> Hoàn tác
        </Button>
      )}
    </div>
  );
}

// ── 3 phương án ảnh ──

export interface CardPreview {
  spec: SocialCardSpec;
  image: string | null;
  error: string | null;
}

export function CardVariants({ previews, onPick, busy, onClose }: { previews: CardPreview[]; onPick: (p: CardPreview) => void; busy: boolean; onClose: () => void }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Chọn một phương án ảnh (ảnh xem trước thu nhỏ, chưa lưu). Vẫn sửa tay được chữ trên ảnh và đổi ảnh thật sau khi chọn.</p>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Đóng
        </Button>
      </div>
      <div className="flex snap-x gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible">
        {previews.map((p, i) => (
          <figure key={i} className="w-56 shrink-0 snap-start space-y-2 sm:w-auto">
            {p.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- ảnh xem trước dạng data URL do máy chủ vẽ, không lưu kho
              <img src={p.image} alt={`Phương án ảnh ${i + 1}: ${p.spec.fields.headline}`} className="aspect-[4/5] w-full rounded-xl border border-border object-cover" />
            ) : (
              <div className="grid aspect-[4/5] w-full place-items-center rounded-xl border border-dashed border-border p-3 text-center text-xs text-danger">{p.error ?? "Không vẽ được"}</div>
            )}
            <figcaption className="text-xs text-muted">
              {SOCIAL_CARD_TEMPLATE_INFO[p.spec.template].name}
              {p.spec.motif ? ` · ${SOCIAL_MOTIF_INFO[p.spec.motif].name}` : ""}
            </figcaption>
            <Button size="sm" variant="secondary" className="w-full" disabled={busy || !p.image} onClick={() => onPick(p)}>
              Chọn ảnh này
            </Button>
          </figure>
        ))}
      </div>
    </div>
  );
}

// ── Chọn dịp (tuỳ chọn) ──

const loadUpcoming = ({ from, to }: { from: string; to: string }) => getSocialCalendar({ from, to });

export function OccasionPicker({ value, onChange }: { value: string | null; onChange: (o: OccasionOccurrence | null) => void }) {
  const today = vnToday();
  const { data } = useData(loadUpcoming, { from: today, to: addIsoDays(today, 120) });
  const list = data?.occasions ?? [];
  const key = (o: OccasionOccurrence) => `${o.key}|${o.date}`;
  return (
    <Field label="Dịp (tuỳ chọn)" hint="Chọn dịp để AI viết đúng giọng và gợi ý mẫu “Mừng dịp lễ” với hoạ tiết của dịp. Ngày do hệ thống tính.">
      {(p) => (
        <Select {...p} value={value ?? ""} onChange={(e) => onChange(list.find((o) => key(o) === e.target.value) ?? null)} className={cn(!data && "opacity-70")}>
          <option value="">Không gắn dịp</option>
          {value && !list.some((o) => key(o) === value) && <option value={value}>Dịp đã chọn</option>}
          {list.map((o) => (
            <option key={key(o)} value={key(o)}>
              {formatDate(o.date)} – {o.name}
              {o.lunarLabel ? ` (${o.lunarLabel})` : ""}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}
