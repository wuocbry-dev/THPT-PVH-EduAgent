"use client";

import {
  SOCIAL_CARD_FIELD_LIMITS,
  SOCIAL_CARD_TEMPLATE_INFO,
  SOCIAL_CARD_TEMPLATES,
  SOCIAL_LUNAR_LABEL_MAX,
  SOCIAL_CHANNEL_NAMES,
  SOCIAL_MOTIF_INFO,
  SOCIAL_MOTIFS,
  SOCIAL_PHOTO_MAX,
  SOCIAL_RESHARE_CONFIRM,
  SOCIAL_STUDENT_PHOTO_NOTE,
  SOCIAL_ZALO_TITLE_MAX,
  type OccasionOccurrence,
  type OccasionTone,
  type SocialAccountsDto,
  type SocialAiMode,
  type SocialCardSpec,
  type SocialMotif,
  type SocialOccasionRef,
  type SocialTextVariant,
  type SocialCardField,
  type SocialCardFields,
  type SocialCardTemplate,
  type SocialChannel,
  type SocialPostDto,
  type SocialSourcePreviewDto,
} from "@pvh/shared";
import { ImagePlus, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ChangeEvent } from "react";
import { uploadMedia } from "@/features/media";
import { ApiError } from "@/shared/lib/api-client";
import { formatDate, formatDateTime, fromDateTimeLocal, toDateTimeLocal, vnToday } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { errorText } from "@/shared/lib/use-data";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { Alert, Button, Checkbox, cn, DateTimeInput, Field, FileInput, FormActions, Input, Section, Select, Textarea, useConfirm, useToast } from "@/shared/ui";
import {
  createSocialPost,
  previewSocialCards,
  renderSocialCard,
  scheduleSocialPost,
  updateSocialPost,
  writeSocialText,
  type SocialCardBody,
  type SocialPostInput,
  type SocialSourceInput,
} from "../api/social-api";
import { CardVariants, OccasionPicker, QuickEdits, TextVariants, type CardPreview } from "./social-ai-tools";
import { FacebookPreview, ZaloPreview } from "./social-preview";
import { SocialStatusBadge } from "./social-status";

type Photo = { mediaId: string; url: string };
type Errors = Partial<Record<"facebookText" | "zaloTitle" | "zaloText" | "cardFields" | "channels" | "publishAt", string>>;

const FIELD_LABELS: Record<SocialCardField, string> = {
  badge: "Nhãn nhỏ",
  headline: "Tiêu đề trên ảnh",
  subline: "Dòng phụ",
  dateLabel: "Ngày trên ảnh (dd/mm/yyyy)",
  bigNumber: "Con số lớn",
  bigLabel: "Nhãn của con số",
  source: "Nguồn câu trích",
  occasion: "Tên dịp",
  lunarLabel: "Ngày âm lịch trên ảnh",
};

// 07:00 sáng hôm sau (giờ Việt Nam), dạng giá trị của DateTimeInput.
function tomorrowSeven(): string {
  const [y, m, d] = vnToday().split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${next.toISOString().slice(0, 10)}T07:00`;
}

function sourceInput(preview: SocialSourcePreviewDto): SocialSourceInput {
  const { kind, id } = preview.source;
  if (kind === "POST" && id) return { kind: "POST", postId: id };
  if (kind === "EVENT" && id) return { kind: "EVENT", eventId: id };
  return { kind: "FREE" };
}

function fieldErrors(err: unknown): Errors {
  if (!(err instanceof ApiError) || !err.fields) return {};
  const out: Errors = {};
  for (const key of ["facebookText", "zaloTitle", "zaloText", "cardFields", "channels", "publishAt"] as const) {
    const msg = err.fields[key]?.[0];
    if (msg) out[key] = msg;
  }
  return out;
}

type Texts = { facebookText: string; zaloTitle: string; zaloText: string };
type ChosenOccasion = { ref: SocialOccasionRef; key: string; name: string; tone: OccasionTone; motif: SocialMotif };
const MOTIF_TEMPLATES = new Set(["occasion", "notice"]);

const counter = (value: string, max: number) => (
  <span className={cn("tabular-nums", value.length > max ? "text-danger" : "text-muted")}>
    {value.length}/{max}
  </span>
);

// Trang soạn bài mạng xã hội: bài mới (từ bài đã đăng, sự kiện hoặc tự do) hoặc sửa bài nháp/đang hẹn.
export function SocialComposer({
  preview,
  accounts,
  post,
  onSaved,
}: {
  preview: SocialSourcePreviewDto;
  accounts: SocialAccountsDto;
  post?: SocialPostDto;
  // Bài đã có: tải lại trang chi tiết sau khi lưu/hẹn (bài mới thì chuyển sang trang chi tiết).
  onSaved?: () => void;
}) {
  const base = usePortalBase();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();

  const facebook = accounts.accounts.find((a) => a.channel === "FACEBOOK");
  const facebookReady = facebook?.status === "ACTIVE";
  const textMax = preview.textMax;

  const [channels, setChannels] = useState<SocialChannel[]>(() => post?.targets.map((t) => t.channel) ?? (facebookReady ? ["FACEBOOK", "ZALO"] : ["ZALO"]));
  const target = (c: SocialChannel) => post?.targets.find((t) => t.channel === c);
  const [facebookText, setFacebookText] = useState(target("FACEBOOK")?.text ?? "");
  const [zaloTitle, setZaloTitle] = useState(target("ZALO")?.title ?? preview.source.title ?? "");
  const [zaloText, setZaloText] = useState(target("ZALO")?.text ?? "");
  const [template, setTemplate] = useState<SocialCardTemplate>(post?.template ?? (preview.source.kind === "EVENT" ? "notice" : preview.photos.length ? "news" : "notice"));
  const [fields, setFields] = useState<SocialCardFields>(
    () =>
      post?.cardFields ?? {
        headline: (preview.source.title ?? "").slice(0, SOCIAL_CARD_FIELD_LIMITS.headline),
        ...(preview.source.date ? { dateLabel: formatDate(preview.source.date) } : {}),
      },
  );
  const [photos, setPhotos] = useState<Photo[]>(() => post?.photos.map((p) => ({ mediaId: p.mediaId, url: p.url })) ?? []);
  const [card, setCard] = useState<{ mediaId: string; url: string } | null>(post?.cardMediaId && post.cardUrl ? { mediaId: post.cardMediaId, url: post.cardUrl } : null);
  const [cardStale, setCardStale] = useState(false);
  const [mode, setMode] = useState<"now" | "schedule">("schedule");
  const [publishAt, setPublishAt] = useState(() => (post?.publishAt ? toDateTimeLocal(post.publishAt) : tomorrowSeven()));
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState<null | "ai" | "card" | "cards" | "upload" | "save" | "schedule">(null);
  // Bước 55: dịp gắn với bài, hoạ tiết, 3 phương án chữ/ảnh, sửa nhanh + hoàn tác.
  const [occasion, setOccasion] = useState<ChosenOccasion | null>(() =>
    post?.occasion
      ? { ref: { occasionKey: post.occasion.occasionKey, customId: post.occasion.customId, occursOn: post.occasion.date }, key: `${post.occasion.key}|${post.occasion.date}`, name: post.occasion.name, tone: post.occasion.tone, motif: (post.cardMotif as SocialMotif) ?? "generic" }
      : null,
  );
  const [motif, setMotif] = useState<SocialMotif | null>((post?.cardMotif as SocialMotif | null) ?? null);
  const [variants, setVariants] = useState<SocialTextVariant[] | null>(null);
  const [aiCards, setAiCards] = useState<SocialCardSpec[]>([]);
  const [history, setHistory] = useState<Texts[]>([]);
  const [quickBusy, setQuickBusy] = useState<SocialAiMode | null>(null);
  const [cardPreviews, setCardPreviews] = useState<CardPreview[] | null>(null);
  const solemn = occasion?.tone === "solemn";
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const info = SOCIAL_CARD_TEMPLATE_INFO[template];
  const uploaded = useMemo(() => photos.filter((p) => !preview.photos.some((s) => s.mediaId === p.mediaId)), [photos, preview.photos]);
  const choosable = [...preview.photos.map((p) => ({ mediaId: p.mediaId, url: p.url })), ...uploaded];
  const isFree = preview.source.kind === "FREE";

  const touchCard = () => card && setCardStale(true);
  const setField = (key: SocialCardField, value: string) => {
    setFields((f) => ({ ...f, [key]: value }));
    touchCard();
  };
  const toggleChannel = (c: SocialChannel, on: boolean) => setChannels((list) => (on ? [...list.filter((x) => x !== c), c].sort() : list.filter((x) => x !== c)));
  const togglePhoto = (p: Photo) => {
    setPhotos((list) => (list.some((x) => x.mediaId === p.mediaId) ? list.filter((x) => x.mediaId !== p.mediaId) : list.length >= SOCIAL_PHOTO_MAX ? list : [...list, p]));
    touchCard();
  };

  async function onUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (photos.length >= SOCIAL_PHOTO_MAX) return toast.error(`Chọn tối đa ${SOCIAL_PHOTO_MAX} ảnh thật`);
    setBusy("upload");
    try {
      const media = await uploadMedia(file);
      if (media.kind !== "IMAGE") throw new Error("Chỉ chọn được ảnh");
      setPhotos((list) => [...list, { mediaId: media.id, url: media.url }]);
      touchCard();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const currentTexts = (): Texts => ({ facebookText, zaloTitle, zaloText });
  const applyTexts = (t: Partial<Texts>) => {
    setHistory((h) => [...h.slice(-9), currentTexts()]);
    if (t.facebookText !== undefined) setFacebookText(t.facebookText);
    if (t.zaloTitle !== undefined) setZaloTitle(t.zaloTitle);
    if (t.zaloText !== undefined) setZaloText(t.zaloText);
  };
  const pickVariant = (v: SocialTextVariant) =>
    applyTexts({
      ...(v.facebookText !== null ? { facebookText: v.facebookText } : {}),
      ...(v.zaloTitle !== null ? { zaloTitle: v.zaloTitle } : {}),
      ...(v.zaloText !== null ? { zaloText: v.zaloText } : {}),
    });
  const undo = () =>
    setHistory((h) => {
      const last = h.at(-1);
      if (last) {
        setFacebookText(last.facebookText);
        setZaloTitle(last.zaloTitle);
        setZaloText(last.zaloText);
      }
      return h.slice(0, -1);
    });

  function pickOccasion(o: OccasionOccurrence | null) {
    if (!o) {
      setOccasion(null);
      return;
    }
    setOccasion({ ref: { occasionKey: o.custom ? null : o.key, customId: o.customId, occursOn: o.date }, key: `${o.key}|${o.date}`, name: o.name, tone: o.tone, motif: o.motif });
    setMotif(o.motif);
    setTemplate("occasion");
    setFields((f) => ({
      ...f,
      headline: f.headline || o.name.slice(0, SOCIAL_CARD_FIELD_LIMITS.headline),
      occasion: o.name.slice(0, SOCIAL_CARD_FIELD_LIMITS.occasion),
      dateLabel: formatDate(o.date),
      ...(o.lunarLabel ? { lunarLabel: o.lunarLabel } : {}),
    }));
    touchCard();
  }

  async function onWrite() {
    if (channels.length === 0) return setErrors({ channels: "Chọn ít nhất một kênh" });
    if (isFree && !hint.trim() && !occasion) return setFormError("Bài tự do cần vài dòng gợi ý (hoặc chọn dịp) để AI viết.");
    setBusy("ai");
    setFormError(null);
    try {
      const r = await writeSocialText({
        source: sourceInput(preview),
        channels,
        hint: hint.trim() || null,
        mode: "variants",
        occasion: occasion?.ref ?? null,
        photoMediaIds: uploaded.map((p) => p.mediaId),
      });
      setVariants(r.variants);
      setAiCards(r.cards);
      // Chưa có ảnh thẻ: điền sẵn ô ảnh theo phương án ảnh đầu tiên.
      if (!card && r.cards[0]) {
        setTemplate(r.cards[0].template);
        setFields((f) => ({ ...r.cards[0]!.fields, dateLabel: r.cards[0]!.fields.dateLabel ?? f.dateLabel }));
        setMotif(r.cards[0].motif);
      }
      toast.info(`AI đề xuất ${r.variants.length} phương án chữ${r.cards.length ? ` và ${r.cards.length} phương án ảnh` : ""}${r.droppedCards ? ` (bỏ ${r.droppedCards} phương án ảnh không hợp lệ)` : ""}.`);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function onQuickEdit(mode: Exclude<SocialAiMode, "variants">) {
    if (!facebookText.trim() && !zaloText.trim()) return setFormError("Chưa có chữ để sửa nhanh.");
    setQuickBusy(mode);
    setFormError(null);
    try {
      const r = await writeSocialText({
        source: sourceInput(preview),
        channels,
        hint: null,
        mode,
        currentText: { facebookText: channels.includes("FACEBOOK") ? facebookText : null, zaloTitle: channels.includes("ZALO") ? zaloTitle : null, zaloText: channels.includes("ZALO") ? zaloText : null },
        occasion: occasion?.ref ?? null,
      });
      if (r.variants[0]) pickVariant(r.variants[0]);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setQuickBusy(null);
    }
  }

  const cardBody = (spec: SocialCardSpec): SocialCardBody => {
    const specInfo = SOCIAL_CARD_TEMPLATE_INFO[spec.template];
    const only = Object.fromEntries(Object.entries(spec.fields).filter(([k, v]) => (specInfo.fields as readonly string[]).includes(k) && v?.trim())) as SocialCardFields;
    return {
      template: spec.template,
      fields: { ...only, headline: spec.fields.headline },
      photoMediaId: specInfo.photo === "none" ? null : spec.photoMediaId,
      sourcePostId: preview.source.kind === "POST" ? preview.source.id : null,
      motif: MOTIF_TEMPLATES.has(spec.template) ? spec.motif : null,
      tone: occasion?.tone ?? null,
    };
  };

  // Phương án ảnh khi AI chưa đề xuất: từ chữ hiện tại, đổi mẫu/hoạ tiết (dịp trang trọng không dùng mẫu "chúc mừng").
  function derivedSpecs(): SocialCardSpec[] {
    const photo = photos[0]?.mediaId ?? null;
    const candidates: SocialCardSpec[] = [
      { template, motif: MOTIF_TEMPLATES.has(template) ? motif : null, fields, photoMediaId: photo },
      ...(occasion ? [{ template: "occasion" as const, motif: motif ?? occasion.motif, fields: { ...fields, occasion: occasion.name.slice(0, SOCIAL_CARD_FIELD_LIMITS.occasion) }, photoMediaId: photo }] : []),
      ...(occasion ? [{ template: "occasion" as const, motif: motif ?? occasion.motif, fields: { ...fields, occasion: occasion.name.slice(0, SOCIAL_CARD_FIELD_LIMITS.occasion) }, photoMediaId: null }] : []),
      { template: "notice", motif: motif ?? occasion?.motif ?? null, fields, photoMediaId: null },
      ...(photo ? [{ template: "news" as const, motif: null, fields, photoMediaId: photo }] : []),
      ...(!solemn ? [{ template: "celebrate" as const, motif: null, fields, photoMediaId: photo }] : []),
    ];
    const seen = new Set<string>();
    return candidates.filter((c) => {
      const k = `${c.template}|${c.motif}|${c.photoMediaId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 3);
  }

  async function onCardVariants() {
    if (!fields.headline?.trim() && !aiCards.length) return setErrors((e) => ({ ...e, cardFields: "Nhập tiêu đề trên ảnh trước" }));
    setBusy("cards");
    setFormError(null);
    try {
      const specs = aiCards.length ? aiCards : derivedSpecs();
      const r = await previewSocialCards(specs.map(cardBody));
      setCardPreviews(specs.map((spec, i) => ({ spec, image: r.previews[i]?.image ?? null, error: r.previews[i]?.error ?? null })));
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function pickCard(p: CardPreview) {
    setTemplate(p.spec.template);
    setFields(p.spec.fields);
    setMotif(p.spec.motif);
    if (p.spec.photoMediaId) {
      const chosen = choosable.find((x) => x.mediaId === p.spec.photoMediaId);
      if (chosen) setPhotos((list) => [chosen, ...list.filter((x) => x.mediaId !== chosen.mediaId)].slice(0, SOCIAL_PHOTO_MAX));
    }
    setBusy("card");
    try {
      const result = await renderSocialCard(cardBody(p.spec));
      setCard({ mediaId: result.mediaId, url: result.url });
      setCardStale(false);
      setCardPreviews(null);
      toast.success("Đã tạo ảnh thẻ theo phương án đã chọn.");
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function onRenderCard() {
    setBusy("card");
    setFormError(null);
    setErrors((e) => ({ ...e, cardFields: undefined }));
    try {
      const result = await renderSocialCard(cardBody({ template, motif, fields, photoMediaId: photos[0]?.mediaId ?? null }));
      setCard({ mediaId: result.mediaId, url: result.url });
      setCardStale(false);
    } catch (err) {
      const f = fieldErrors(err);
      if (f.cardFields) setErrors((e) => ({ ...e, cardFields: f.cardFields }));
      else setFormError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  function input(): SocialPostInput {
    return {
      channels,
      facebookText: channels.includes("FACEBOOK") ? facebookText : null,
      zaloTitle: channels.includes("ZALO") ? zaloTitle : null,
      zaloText: channels.includes("ZALO") ? zaloText : null,
      template,
      cardFields: fields,
      cardMediaId: card?.mediaId ?? null,
      photoMediaIds: photos.map((p) => p.mediaId),
      cardMotif: MOTIF_TEMPLATES.has(template) ? motif : null,
      occasion: occasion?.ref ?? null,
    };
  }

  // Lưu (tạo mới hoặc sửa) rồi trả bài đã lưu; lỗi theo ô hiện ngay dưới ô.
  async function save(): Promise<SocialPostDto | null> {
    setErrors({});
    setFormError(null);
    try {
      return post ? await updateSocialPost(post.id, input()) : await createSocialPost({ ...input(), source: sourceInput(preview) });
    } catch (err) {
      const f = fieldErrors(err);
      setErrors(f);
      setFormError(Object.keys(f).length ? "Còn ô chưa hợp lệ, xem lỗi dưới từng ô." : errorText(err));
      return null;
    }
  }

  const done = (id: string) => (post ? onSaved?.() : router.replace(`${base}/mang-xa-hoi/${id}`));

  async function onSaveDraft() {
    setBusy("save");
    const saved = await save();
    setBusy(null);
    if (!saved) return;
    toast.success("Đã lưu bài.");
    done(saved.id);
  }

  async function onSchedule() {
    if (channels.length === 0) return setErrors({ channels: "Chọn ít nhất một kênh" });
    if (!card || cardStale) return setFormError("Bấm “Tạo ảnh” để có ảnh thẻ khớp với chữ hiện tại trước khi hẹn đăng.");
    if (mode === "schedule" && !publishAt) return setErrors({ publishAt: "Chọn giờ đăng" });
    const when = mode === "now" ? "ngay bây giờ" : `lúc ${formatDateTime(fromDateTimeLocal(publishAt))}`;
    const ok = await confirm({
      title: mode === "now" ? "Đăng ngay?" : "Hẹn đăng bài?",
      message: (
        <span className="block space-y-2">
          <span className="block">
            Đăng lên {channels.map((c) => SOCIAL_CHANNEL_NAMES[c]).join(" và ")} {when}, kèm ảnh thẻ
            {photos.length ? ` và ${photos.length} ảnh thật` : ""}.
          </span>
          {channels.includes("ZALO") && <span className="block">Zalo đăng tay: đúng giờ hệ thống nhắc bạn kèm chữ và ảnh để đăng.</span>}
          <span className="block font-medium">{SOCIAL_STUDENT_PHOTO_NOTE}</span>
        </span>
      ),
      confirmLabel: mode === "now" ? "Đăng ngay" : "Hẹn đăng",
    });
    if (!ok) return;
    setBusy("schedule");
    const saved = await save();
    if (!saved) return setBusy(null);
    const body = mode === "now" ? { now: true } : { publishAt: fromDateTimeLocal(publishAt) };
    try {
      await scheduleSocialPost(saved.id, body);
    } catch (err) {
      if (err instanceof ApiError && err.code === SOCIAL_RESHARE_CONFIRM) {
        setBusy(null);
        const again = await confirm({ title: "Chia sẻ lại?", message: err.message, confirmLabel: "Vẫn chia sẻ lại" });
        if (!again) return done(saved.id);
        setBusy("schedule");
        try {
          await scheduleSocialPost(saved.id, { ...body, confirmReshare: true });
        } catch (err2) {
          setBusy(null);
          setFormError(errorText(err2));
          return;
        }
      } else {
        setBusy(null);
        const f = fieldErrors(err);
        setErrors(f);
        setFormError(errorText(err));
        if (!post) done(saved.id);
        return;
      }
    }
    setBusy(null);
    toast.success(mode === "now" ? "Đã gửi đăng ngay." : "Đã hẹn đăng.");
    done(saved.id);
  }

  const previewImages = [card?.url, ...photos.map((p) => p.url)].filter((u): u is string => !!u).map(mediaSrc);
  const previewWhen = mode === "now" ? "Vừa xong" : publishAt ? formatDateTime(fromDateTimeLocal(publishAt)) : "Chưa chọn giờ";

  return (
    <div className="space-y-8">
      <Section title="Nguồn">
        {isFree ? (
          <p className="text-sm text-muted">Bài tự do (không gắn bài website hay sự kiện). Tối đa {textMax} ký tự mỗi kênh.</p>
        ) : (
          <div className="space-y-1 text-sm">
            <p className="font-medium">{preview.source.title ?? "Nguồn đã bị xoá"}</p>
            <p className="text-muted">
              {preview.source.kind === "POST" ? "Bài website" : "Sự kiện"}
              {preview.source.date ? ` · ${formatDateTime(preview.source.date)}` : ""}
              {preview.source.url && (
                <>
                  {" · "}
                  <a href={preview.source.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                    Xem trên website
                  </a>
                </>
              )}
            </p>
          </div>
        )}
        {preview.shares.filter((s) => s.id !== post?.id).length > 0 && (
          <Alert tone="info" title="Bài này đã có bài mạng xã hội khác" className="mt-3">
            <ul className="space-y-1">
              {preview.shares
                .filter((s) => s.id !== post?.id)
                .map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2">
                    <a href={`${base}/mang-xa-hoi/${s.id}`} className="text-primary underline">
                      {s.publishAt ? formatDateTime(s.publishAt) : "Chưa hẹn giờ"}
                    </a>
                    <SocialStatusBadge status={s.status} />
                  </li>
                ))}
            </ul>
          </Alert>
        )}
      </Section>

      <Section title="Kênh">
        <div className="space-y-1">
          <Checkbox
            label="Facebook (tự đăng lên Fanpage)"
            description={facebookReady ? `Fanpage: ${facebook?.name}` : "Chưa kết nối Fanpage. Nhờ Quản trị kết nối Fanpage ở mục “Kết nối mạng xã hội”."}
            checked={channels.includes("FACEBOOK")}
            disabled={!facebookReady}
            onChange={(e) => toggleChannel("FACEBOOK", e.target.checked)}
          />
          <Checkbox
            label="Zalo (bán tự động)"
            description="Đúng giờ hệ thống nhắc bạn kèm chữ và ảnh thẻ để đăng tay lên trang Zalo của trường."
            checked={channels.includes("ZALO")}
            onChange={(e) => toggleChannel("ZALO", e.target.checked)}
          />
          {errors.channels && <p className="text-sm text-danger">{errors.channels}</p>}
        </div>
      </Section>

      <Section
        title="Chữ"
        description="Liên kết ngoài website của trường sẽ bị bỏ; hệ thống tự thêm liên kết tới bài và hashtag của trường."
        actions={
          <Button variant="secondary" size="sm" onClick={onWrite} disabled={busy !== null}>
            <Sparkles aria-hidden className="size-4" /> {busy === "ai" ? "Đang viết…" : "Viết giúp bằng AI"}
          </Button>
        }
      >
        <div className="space-y-4">
          <OccasionPicker value={occasion?.key ?? null} onChange={pickOccasion} />
          {solemn && <Alert tone="info">Dịp trang trọng: không emoji, không dùng chữ “chúc mừng”; ảnh chỉ dùng hoạ tiết trang nhã.</Alert>}
          <Field label="Gợi ý cho AI (tuỳ chọn)" hint={isFree ? "Bài tự do: ghi nội dung chính để AI viết thành bài." : "Vd. nhấn mạnh giờ tập trung, mời phụ huynh."}>
            {(p) => <Input {...p} value={hint} maxLength={500} onChange={(e) => setHint(e.target.value)} />}
          </Field>
          {variants && <TextVariants variants={variants} onPick={pickVariant} onClose={() => setVariants(null)} />}
          {channels.includes("FACEBOOK") && (
            <Field label="Chữ đăng Facebook" error={errors.facebookText} hint={counter(facebookText, textMax)}>
              {(p) => <Textarea {...p} rows={7} value={facebookText} onChange={(e) => setFacebookText(e.target.value)} />}
            </Field>
          )}
          {channels.includes("ZALO") && (
            <>
              <Field label="Tiêu đề bài Zalo" error={errors.zaloTitle} hint={counter(zaloTitle, SOCIAL_ZALO_TITLE_MAX)}>
                {(p) => <Input {...p} value={zaloTitle} onChange={(e) => setZaloTitle(e.target.value)} />}
              </Field>
              <Field label="Nội dung bài Zalo" error={errors.zaloText} hint={counter(zaloText, textMax)}>
                {(p) => <Textarea {...p} rows={6} value={zaloText} onChange={(e) => setZaloText(e.target.value)} />}
              </Field>
            </>
          )}
          {(facebookText.trim() || zaloText.trim() || history.length > 0) && (
            <QuickEdits solemn={solemn} busy={quickBusy} canUndo={history.length > 0} onEdit={onQuickEdit} onUndo={undo} />
          )}
        </div>
      </Section>

      <Section title="Ảnh" description={`Ảnh thẻ theo mẫu của trường (4:5) đăng đầu tiên, kèm tối đa ${SOCIAL_PHOTO_MAX} ảnh thật. ${SOCIAL_STUDENT_PHOTO_NOTE}`}>
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Mẫu ảnh</legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {SOCIAL_CARD_TEMPLATES.map((t) => (
                <label
                  key={t}
                  className={cn(
                    "cursor-pointer rounded-xl border p-3 text-sm has-focus-visible:ring-2 has-focus-visible:ring-accent",
                    t === template ? "border-primary bg-primary-soft" : "border-border hover:bg-surface-muted",
                  )}
                >
                  <input
                    type="radio"
                    name="template"
                    value={t}
                    checked={t === template}
                    onChange={() => {
                      setTemplate(t);
                      touchCard();
                    }}
                    className="sr-only"
                  />
                  <span className="block font-medium">{SOCIAL_CARD_TEMPLATE_INFO[t].name}</span>
                  <span className="mt-1 block text-xs text-muted">{SOCIAL_CARD_TEMPLATE_INFO[t].description}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {MOTIF_TEMPLATES.has(template) && (
            <Field label="Hoạ tiết" hint={template === "notice" ? "Mẫu Thông báo: hoạ tiết nhỏ ở góc (bỏ trống = không hoạ tiết)." : "Mẫu Mừng dịp lễ: hoạ tiết lớn theo dịp."}>
              {(p) => (
                <Select
                  {...p}
                  value={motif ?? ""}
                  onChange={(e) => {
                    setMotif((e.target.value || null) as SocialMotif | null);
                    touchCard();
                  }}
                >
                  {template === "notice" && <option value="">Không hoạ tiết</option>}
                  {SOCIAL_MOTIFS.filter((m) => !solemn || SOCIAL_MOTIF_INFO[m].solemn).map((m) => (
                    <option key={m} value={m}>
                      {SOCIAL_MOTIF_INFO[m].name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {info.fields.map((key) => {
              const max = key === "dateLabel" ? 10 : key === "lunarLabel" ? SOCIAL_LUNAR_LABEL_MAX : SOCIAL_CARD_FIELD_LIMITS[key];
              const value = fields[key] ?? "";
              return (
                <Field key={key} label={FIELD_LABELS[key]} required={key === "headline"} hint={counter(value, max)}>
                  {(p) => <Input {...p} value={value} maxLength={max + 20} onChange={(e) => setField(key, e.target.value)} />}
                </Field>
              );
            })}
          </div>
          {errors.cardFields && <p className="text-sm text-danger">{errors.cardFields}</p>}

          <div className="space-y-2">
            <p className="text-sm font-medium">
              Ảnh thật ({photos.length}/{SOCIAL_PHOTO_MAX}){info.photo === "required" ? " – mẫu này cần ít nhất một ảnh, ảnh chọn đầu tiên lên ảnh thẻ" : ""}
              {info.photo === "optional" ? " – ảnh chọn đầu tiên lên ảnh thẻ (tuỳ chọn)" : ""}
            </p>
            {choosable.length > 0 ? (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {choosable.map((p) => {
                  const index = photos.findIndex((x) => x.mediaId === p.mediaId);
                  return (
                    <li key={p.mediaId}>
                      <button
                        type="button"
                        aria-pressed={index >= 0}
                        aria-label={index >= 0 ? `Bỏ chọn ảnh thứ ${index + 1}` : "Chọn ảnh"}
                        onClick={() => togglePhoto(p)}
                        className={cn("relative block w-full overflow-hidden rounded-xl border-2", index >= 0 ? "border-primary" : "border-transparent")}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh trong kho của hệ thống */}
                        <img src={mediaSrc(p.url)} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                        {index >= 0 && (
                          <span className="absolute top-1 left-1 flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                            {index + 1}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Bài nguồn không có ảnh. Tự tải ảnh lên nếu cần.</p>
            )}
            <FileInput
              label="Tải ảnh lên"
              buttonLabel={busy === "upload" ? "Đang tải…" : "Chọn ảnh"}
              accept="image/jpeg,image/png,image/webp"
              disabled={busy !== null || photos.length >= SOCIAL_PHOTO_MAX}
              onChange={onUpload}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={onRenderCard} disabled={busy !== null || !fields.headline?.trim()}>
              <ImagePlus aria-hidden className="size-4" /> {busy === "card" ? "Đang tạo ảnh…" : card ? "Tạo lại ảnh" : "Tạo ảnh"}
            </Button>
            <Button variant="secondary" onClick={onCardVariants} disabled={busy !== null}>
              {busy === "cards" ? "Đang vẽ 3 phương án…" : "Tạo 3 phương án"}
            </Button>
            {cardStale && <span className="text-sm text-warning">Chữ hoặc ảnh đã đổi, bấm “Tạo lại ảnh” để ảnh thẻ khớp.</span>}
          </div>
          {cardPreviews && <CardVariants previews={cardPreviews} busy={busy !== null} onPick={pickCard} onClose={() => setCardPreviews(null)} />}
        </div>
      </Section>

      <Section title="Xem trước" description="Khung mô phỏng để hình dung, không phải giao diện thật của Facebook/Zalo.">
        <div className="grid gap-6 md:grid-cols-2">
          {channels.includes("FACEBOOK") && <FacebookPreview pageName={facebook?.name ?? "Fanpage của trường"} when={previewWhen} text={facebookText} images={previewImages} />}
          {channels.includes("ZALO") && <ZaloPreview title={zaloTitle} text={zaloText} image={card ? mediaSrc(card.url) : null} />}
          {channels.length === 0 && <p className="text-sm text-muted">Chọn ít nhất một kênh để xem trước.</p>}
        </div>
      </Section>

      <Section title="Giờ đăng">
        <div className="space-y-3">
          <div role="radiogroup" aria-label="Giờ đăng" className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="mode" checked={mode === "schedule"} onChange={() => setMode("schedule")} /> Hẹn giờ
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="mode" checked={mode === "now"} onChange={() => setMode("now")} /> Đăng ngay
            </label>
          </div>
          {mode === "schedule" && (
            <Field label="Giờ đăng" error={errors.publishAt} hint="Ít nhất 5 phút sau hiện tại, tối đa 30 ngày.">
              {(p) => <DateTimeInput {...p} value={publishAt} onValueChange={setPublishAt} />}
            </Field>
          )}
        </div>
      </Section>

      {formError && <Alert tone="danger">{formError}</Alert>}
      <FormActions>
        <Button variant="secondary" onClick={onSaveDraft} disabled={busy !== null}>
          {busy === "save" ? "Đang lưu…" : post ? "Lưu thay đổi" : "Lưu nháp"}
        </Button>
        <Button onClick={onSchedule} disabled={busy !== null || channels.length === 0}>
          {busy === "schedule" ? "Đang gửi…" : mode === "now" ? "Đăng ngay" : post?.status === "SCHEDULED" ? "Lưu và hẹn lại" : "Hẹn đăng"}
        </Button>
      </FormActions>
    </div>
  );
}
