"use client";

import {
  ANNOUNCEMENT_CONTENT_MAX,
  ANNOUNCEMENT_EDIT_HOURS,
  ANNOUNCEMENT_MAX_FILES,
  ANNOUNCEMENT_STATE_NAMES,
  ANNOUNCEMENT_TITLE_MAX,
  AUDIENCE_NAMES,
  type AnnouncementDto,
  type Audience,
  type AudienceTargetsDto,
} from "@pvh/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { importantPreview, type ImportantPreview } from "@/features/notify-email";
import { formatDateTime, fromDateTimeLocal, toDateTimeLocal } from "@/shared/lib/format";
import { formatBytes, uploadPrivateFile } from "@/shared/lib/private-upload";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  cancelAnnouncement,
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncementRevisions,
  getAnnouncementTargets,
  listSentAnnouncements,
  updateAnnouncement,
} from "../api/announcements-api";
import { AnnouncementFiles } from "./announcement-files";
import {
  Badge,
  Button,
  buttonStyles,
  Checkbox,
  DataState,
  DateInput,
  DateTimeInput,
  Dialog,
  EmptyState,
  errorClass,
  ErrorState,
  FileInput,
  FormActions,
  Input,
  Select,
  Skeleton,
  Textarea,
  useConfirm,
  useToast,
} from "@/shared/ui";

// Nội dung gõ dạng văn bản thường: mỗi đoạn (cách nhau bằng dòng trống) thành một <p>, xuống dòng thành <br>.
// Ký tự HTML được thoát; máy chủ vẫn làm sạch lại lần nữa.
function toHtml(text: string): string {
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => `<p>${escape(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// Ngược lại để sửa: đoạn → dòng trống, <br> → xuống dòng, bỏ thẻ khác.
function fromHtml(html: string): string {
  return html
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

const STATE_TONE = { SCHEDULED: "warning", SENT: "success", CANCELLED: "neutral" } as const;

function AnnouncementForm({
  targets: t,
  editing,
  onDone,
  onCancel,
}: {
  targets: AudienceTargetsDto;
  editing: AnnouncementDto | null;
  onDone: (a: AnnouncementDto) => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const sent = editing?.state === "SENT";
  const [audience, setAudience] = useState<Audience>(editing?.audience ?? "CLASS");
  const [keep, setKeep] = useState<string[]>(editing?.attachments.map((f) => f.id) ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const audiences: Audience[] = t.manageAll ? ["SCHOOL", "GRADE", "CLASS", "TEACHERS"] : ["CLASS"];
  // Bước 43: "Quan trọng" → email (và Telegram) cho người nhận; xem trước số lượt còn lại trong tuần và số người nhận email.
  const formRef = useRef<HTMLFormElement>(null);
  const [important, setImportant] = useState(editing?.important ?? false);
  const [preview, setPreview] = useState<ImportantPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const refreshPreview = useCallback(async () => {
    const form = formRef.current;
    if (!important || !form) return;
    const data = new FormData(form);
    try {
      setPreview(
        await importantPreview({
          audience: sent && editing ? editing.audience : audience,
          gradeLevel: (sent && editing ? editing.audience : audience) === "GRADE" ? Number(data.get("gradeLevel") ?? editing?.gradeLevel) : null,
          classId: (sent && editing ? editing.audience : audience) === "CLASS" ? String(data.get("classId") ?? editing?.classId ?? "") : null,
        }),
      );
      setPreviewError(null);
    } catch (err) {
      setPreview(null);
      setPreviewError(errorText(err));
    }
  }, [important, audience, sent, editing]);
  useEffect(() => {
    if (!important) return;
    // Đọc lựa chọn lớp/khối sau khi ô chọn vừa hiện ra.
    const timer = setTimeout(() => void refreshPreview(), 0);
    return () => clearTimeout(timer);
  }, [important, refreshPreview]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const expires = String(data.get("expiresAt") ?? "");
    const publish = String(data.get("publishAt") ?? "");
    const files = data.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (keep.length + files.length > ANNOUNCEMENT_MAX_FILES) return setError(`Tối đa ${ANNOUNCEMENT_MAX_FILES} tệp/ảnh mỗi thông báo`);
    setError(null);
    try {
      const uploaded: string[] = [];
      for (const [i, file] of files.entries()) {
        setBusy(`Đang tải tệp ${i + 1}/${files.length}…`);
        uploaded.push((await uploadPrivateFile(file, "ANNOUNCEMENT")).id);
      }
      setBusy(editing ? "Đang lưu…" : "Đang gửi…");
      const common = {
        title: String(data.get("title")).trim(),
        content: toHtml(String(data.get("content"))),
        pinned: data.get("pinned") === "on",
        important,
        expiresAt: expires ? `${expires}T23:59:59+07:00` : null,
        attachmentIds: [...keep, ...uploaded],
      };
      const target = {
        audience,
        gradeLevel: audience === "GRADE" ? Number(data.get("gradeLevel")) : null,
        classId: audience === "CLASS" ? String(data.get("classId")) : null,
        publishAt: publish ? fromDateTimeLocal(publish) : null,
      };
      // Đã gửi: không gửi lại đối tượng/giờ gửi (máy chủ cũng chặn đổi).
      const a = editing
        ? await updateAnnouncement(editing.id, sent ? common : { ...common, ...target })
        : await createAnnouncement({ ...common, ...target });
      form.reset();
      toast.success(
        editing
          ? `Đã lưu "${a.title}".`
          : a.state === "SCHEDULED"
            ? `Đã hẹn gửi "${a.title}" lúc ${formatDateTime(a.publishAt)}.`
            : `Đã gửi "${a.title}" tới ${a.audienceLabel}.`,
      );
      onDone(a);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      onChange={(e) => {
        const name = e.target instanceof HTMLSelectElement ? e.target.name : "";
        if (important && (name === "classId" || name === "gradeLevel")) void refreshPreview();
      }}
      className="max-w-2xl space-y-3"
      aria-label={editing ? "Sửa thông báo" : "Gửi thông báo"}
    >
      {editing && (
        <p className="text-sm text-muted">
          Đang sửa “{editing.title}”.{" "}
          {sent
            ? `Người nhận vẫn giữ trạng thái đã đọc; thông báo hiện "Đã chỉnh sửa". Không đổi được đối tượng sau khi gửi.`
            : "Thông báo chưa tới giờ gửi nên đổi được đối tượng và giờ gửi."}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Gửi tới</span>
          <Select value={audience} onChange={(e) => setAudience(e.target.value as Audience)} className="w-auto" disabled={sent}>
            {audiences.map((a) => (
              <option key={a} value={a}>
                {AUDIENCE_NAMES[a]}
              </option>
            ))}
          </Select>
        </label>
        {audience === "GRADE" && (
          <label className="space-y-1 text-sm">
            <span>Khối</span>
            <Select name="gradeLevel" className="w-auto" disabled={sent} defaultValue={editing?.gradeLevel ?? undefined}>
              {t.grades.map((g) => (
                <option key={g} value={g}>
                  Khối {g}
                </option>
              ))}
            </Select>
          </label>
        )}
        {audience === "CLASS" && (
          <label className="space-y-1 text-sm">
            <span>Lớp</span>
            <Select name="classId" required className="w-auto" disabled={sent} defaultValue={editing?.classId ?? undefined}>
              {t.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.homeroom ? " (chủ nhiệm)" : ""}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      <label className="block space-y-1 text-sm">
        <span>Tiêu đề</span>
        <Input name="title" required maxLength={ANNOUNCEMENT_TITLE_MAX} defaultValue={editing?.title} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Nội dung (cách một dòng trống để sang đoạn mới)</span>
        <Textarea name="content" required rows={6} maxLength={ANNOUNCEMENT_CONTENT_MAX / 2} defaultValue={editing ? fromHtml(editing.content) : ""} />
      </label>
      {editing && editing.attachments.length > 0 && (
        <fieldset className="space-y-1 text-sm">
          <legend className="font-medium">Tệp/ảnh đang có (bỏ chọn để gỡ)</legend>
          {editing.attachments.map((f) => (
            <Checkbox
              key={f.id}
              label={`${f.filename} (${formatBytes(f.size)})`}
              checked={keep.includes(f.id)}
              onChange={(e) => setKeep((k) => (e.target.checked ? [...k, f.id] : k.filter((x) => x !== f.id)))}
            />
          ))}
        </fieldset>
      )}
      <FileInput
        name="files"
        multiple
        accept="application/pdf,.docx,.xlsx,.pptx,image/jpeg,image/png,image/webp,image/gif"
        label="Đính kèm tệp hoặc ảnh (tuỳ chọn)"
        hint={`Tối đa ${ANNOUNCEMENT_MAX_FILES} tệp, mỗi tệp ≤ 20 MB: PDF, Word, Excel, PowerPoint hoặc ảnh. Chỉ người nhận thông báo mở được.`}
      />
      <div className="flex flex-wrap items-end gap-4 text-sm">
        {!sent && (
          <label className="space-y-1">
            <span>Hẹn giờ gửi (để trống = gửi ngay)</span>
            <DateTimeInput
              name="publishAt"
              aria-label="Hẹn giờ gửi"
              defaultValue={editing && editing.state !== "SENT" ? toDateTimeLocal(editing.publishAt) : ""}
            />
          </label>
        )}
        <label className="space-y-1">
          <span>Hiển thị đến hết ngày (tuỳ chọn)</span>
          <DateInput name="expiresAt" className="w-auto" defaultValue={editing?.expiresAt ? toDateTimeLocal(editing.expiresAt).slice(0, 10) : ""} />
        </label>
        <Checkbox name="pinned" label="Ghim lên đầu" defaultChecked={editing?.pinned} className="pb-1" />
      </div>
      <div className="space-y-1 text-sm">
        <Checkbox
          label="Đánh dấu quan trọng"
          description="Gửi thêm email (và Telegram cho người đã liên kết) tới người nhận, nổi lên đầu hộp thông báo. Chỉ dùng cho việc cần biết ngay."
          checked={important}
          disabled={!!editing?.important && sent}
          onChange={(e) => {
            setImportant(e.target.checked);
            if (!e.target.checked) setPreview(null);
          }}
        />
        {important && preview && (
          <p className={preview.unlimited || preview.remaining > 0 ? "text-muted" : "text-danger"}>
            Sẽ gửi email cho {preview.emailRecipients}/{preview.recipients} người nhận (người đã xác minh email).{" "}
            {preview.unlimited ? "" : preview.remaining > 0 ? `Bạn còn ${preview.remaining}/${preview.limit} lần đánh dấu quan trọng trong tuần.` : `Bạn đã dùng hết ${preview.limit} lần đánh dấu quan trọng trong tuần.`}
            {editing?.important ? " Sửa thông báo không gửi email lần nữa." : ""}
          </p>
        )}
        {important && previewError && <p className={errorClass}>{previewError}</p>}
      </div>
      {error && <p className={errorClass}>{error}</p>}
      <FormActions>
        <button type="submit" disabled={busy !== null} className={buttonStyles()}>
          {busy ?? (editing ? "Lưu thay đổi" : "Gửi thông báo")}
        </button>
        {editing && (
          <Button variant="secondary" onClick={onCancel}>
            Huỷ sửa
          </Button>
        )}
      </FormActions>
    </form>
  );
}

function RevisionsDialog({ announcement, onClose }: { announcement: AnnouncementDto; onClose: () => void }) {
  const revisions = useData(getAnnouncementRevisions, announcement.id);
  return (
    <Dialog open onClose={onClose} size="lg" title="Lịch sử sửa" description={`“${announcement.title}”: nội dung trước mỗi lần sửa, mới nhất trước.`}>
      <DataState loading={!revisions.data && !revisions.error} error={revisions.error} onRetry={revisions.reload} empty={revisions.data?.length === 0} emptyTitle="Chưa sửa lần nào.">
        <ol className="space-y-3">
          {revisions.data?.map((r) => (
            <li key={r.id} className="rounded-xl border border-border p-3 text-sm">
              <p className="text-xs text-muted">
                Sửa lúc {formatDateTime(r.createdAt)} bởi {r.editorName}
              </p>
              <p className="font-semibold">{r.title}</p>
              <div className="rich-content mt-1" dangerouslySetInnerHTML={{ __html: r.content }} />
            </li>
          ))}
        </ol>
      </DataState>
    </Dialog>
  );
}

// Gửi thông báo: BGH chọn mọi đối tượng; giáo viên chỉ chọn lớp mình dạy hoặc chủ nhiệm. Kèm danh sách đã gửi/đã hẹn,
// sửa (người gửi trong 24 giờ, BGH lúc nào cũng được), huỷ hẹn giờ, xem lịch sử sửa.
export function AnnouncementComposer() {
  const ask = useConfirm();
  const toast = useToast();
  const targets = useData(getAnnouncementTargets, undefined);
  const sent = useData(listSentAnnouncements, undefined);
  const [editing, setEditing] = useState<AnnouncementDto | null>(null);
  const [history, setHistory] = useState<AnnouncementDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, done: string) {
    setError(null);
    try {
      await action();
      toast.success(done);
      sent.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (targets.error) return <ErrorState message={targets.error} onRetry={targets.reload} />;
  if (!targets.data) return <Skeleton />;
  const t = targets.data;

  return (
    <div className="space-y-6">
      {!t.manageAll && t.classes.length === 0 ? (
        <p className="text-sm text-muted">Bạn chưa dạy hoặc chủ nhiệm lớp nào trong năm học hiện hành nên chưa gửi được thông báo.</p>
      ) : (
        <AnnouncementForm
          key={editing?.id ?? "new"}
          targets={t}
          editing={editing}
          onCancel={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            sent.reload();
          }}
        />
      )}

      <section className="space-y-2" aria-labelledby="da-gui">
        <h3 id="da-gui" className="font-semibold">
          {t.manageAll ? "Thông báo đã gửi và đã hẹn (toàn trường)" : "Thông báo tôi đã gửi"}
        </h3>
        <p className="text-xs text-muted">Người gửi sửa được trong {ANNOUNCEMENT_EDIT_HOURS} giờ sau khi gửi; sau đó chỉ Ban giám hiệu sửa được.</p>
        {error && <p className={errorClass}>{error}</p>}
        {sent.error && <ErrorState message={sent.error} onRetry={sent.reload} />}
        {sent.data?.length === 0 && <EmptyState>Chưa có thông báo nào.</EmptyState>}
        <ul className="space-y-2">
          {sent.data?.map((a) => (
            <li key={a.id} className="space-y-1 rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <strong>{a.title}</strong>
                <Badge tone={STATE_TONE[a.state]}>
                  {ANNOUNCEMENT_STATE_NAMES[a.state]}
                  {a.state === "SCHEDULED" && ` · ${formatDateTime(a.publishAt)}`}
                </Badge>
                <span className="text-muted">
                  {a.audienceLabel} · {a.state === "SENT" ? formatDateTime(a.publishAt) : `tạo ${formatDateTime(a.createdAt)}`} · {a.createdByName}
                  {a.state === "SENT" && ` · ${a.readCount} người đã đọc`}
                  {a.pinned && " · ghim"}
                  {a.important && " · quan trọng"}
                  {a.expiresAt && ` · hiện đến ${formatDateTime(a.expiresAt)}`}
                  {a.editedAt && ` · đã sửa lúc ${formatDateTime(a.editedAt)}`}
                </span>
              </div>
              <AnnouncementFiles announcementId={a.id} files={a.attachments.filter((f) => !f.mimeType.startsWith("image/"))} />
              <div className="flex flex-wrap gap-2 pt-1">
                {a.canEdit && (
                  <Button variant="secondary" size="sm" onClick={() => setEditing(a)}>
                    Sửa
                  </Button>
                )}
                {a.state === "SCHEDULED" && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      const ok = await ask({
                        title: `Huỷ hẹn gửi "${a.title}"?`,
                        message: "Thông báo sẽ không được gửi. Muốn gửi lại thì bấm Sửa và đặt giờ gửi mới.",
                        confirmLabel: "Huỷ hẹn",
                      });
                      if (ok) await run(() => cancelAnnouncement(a.id), "Đã huỷ hẹn gửi");
                    }}
                  >
                    Huỷ hẹn
                  </Button>
                )}
                {a.revisionCount > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setHistory(a)}>
                    Lịch sử sửa ({a.revisionCount})
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    const ok = await ask({
                      title: `Xoá thông báo "${a.title}"?`,
                      message: "Thông báo, lịch sử sửa và tệp/ảnh đính kèm bị xoá hẳn; người nhận không còn thấy. Không hoàn tác được.",
                      confirmLabel: "Xoá thông báo",
                      tone: "danger",
                    });
                    if (ok) await run(() => deleteAnnouncement(a.id), "Đã xoá thông báo");
                  }}
                >
                  Xoá
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      {history && <RevisionsDialog announcement={history} onClose={() => setHistory(null)} />}
    </div>
  );
}
