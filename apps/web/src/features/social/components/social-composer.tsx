"use client";

import {
  SOCIAL_CARD_FIELD_LIMITS,
  SOCIAL_CARD_TEMPLATE_INFO,
  SOCIAL_CARD_TEMPLATES,
  SOCIAL_CHANNEL_NAMES,
  SOCIAL_PHOTO_MAX,
  SOCIAL_RESHARE_CONFIRM,
  SOCIAL_STUDENT_PHOTO_NOTE,
  SOCIAL_ZALO_TITLE_MAX,
  type SocialAccountsDto,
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
import { Alert, Button, Checkbox, cn, DateTimeInput, Field, FileInput, FormActions, Input, Section, Textarea, useConfirm, useToast } from "@/shared/ui";
import {
  createSocialPost,
  renderSocialCard,
  scheduleSocialPost,
  updateSocialPost,
  writeSocialText,
  type SocialPostInput,
  type SocialSourceInput,
} from "../api/social-api";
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
  const [busy, setBusy] = useState<null | "ai" | "card" | "upload" | "save" | "schedule">(null);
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

  async function onWrite() {
    if (channels.length === 0) return setErrors({ channels: "Chọn ít nhất một kênh" });
    if (isFree && !hint.trim()) return setFormError("Bài tự do cần vài dòng gợi ý để AI viết.");
    setBusy("ai");
    setFormError(null);
    try {
      const draft = await writeSocialText({ source: sourceInput(preview), channels, hint: hint.trim() || null });
      if (draft.facebookText !== null) setFacebookText(draft.facebookText);
      if (draft.zaloTitle !== null) setZaloTitle(draft.zaloTitle);
      if (draft.zaloText !== null) setZaloText(draft.zaloText);
      setTemplate(draft.template);
      setFields((f) => ({ ...draft.cardFields, dateLabel: draft.cardFields.dateLabel ?? f.dateLabel }));
      touchCard();
      toast.info("AI đã điền nháp vào các ô. Đọc lại và sửa trước khi lưu.");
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
      const only = Object.fromEntries(Object.entries(fields).filter(([k, v]) => (info.fields as readonly string[]).includes(k) && v?.trim())) as SocialCardFields;
      const result = await renderSocialCard({
        template,
        fields: { ...only, headline: fields.headline },
        photoMediaId: info.photo === "none" ? null : (photos[0]?.mediaId ?? null),
        sourcePostId: preview.source.kind === "POST" ? preview.source.id : null,
      });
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
          <Field label="Gợi ý cho AI (tuỳ chọn)" hint={isFree ? "Bài tự do: ghi nội dung chính để AI viết thành bài." : "Vd. nhấn mạnh giờ tập trung, mời phụ huynh."}>
            {(p) => <Input {...p} value={hint} maxLength={500} onChange={(e) => setHint(e.target.value)} />}
          </Field>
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
        </div>
      </Section>

      <Section title="Ảnh" description={`Ảnh thẻ theo mẫu của trường (4:5) đăng đầu tiên, kèm tối đa ${SOCIAL_PHOTO_MAX} ảnh thật. ${SOCIAL_STUDENT_PHOTO_NOTE}`}>
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Mẫu ảnh</legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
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

          <div className="grid gap-4 sm:grid-cols-2">
            {info.fields.map((key) => {
              const max = key === "dateLabel" ? 10 : SOCIAL_CARD_FIELD_LIMITS[key];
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
            {cardStale && <span className="text-sm text-warning">Chữ hoặc ảnh đã đổi, bấm “Tạo lại ảnh” để ảnh thẻ khớp.</span>}
          </div>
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
