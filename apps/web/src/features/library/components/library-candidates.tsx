"use client";

import {
  ANSWER_KEY_NONE_TEXT,
  CANDIDATE_STATUS_NAMES,
  CANDIDATE_STATUSES,
  CANDIDATE_TYPE_NAMES,
  LIBRARY_AUDIENCE_NAMES,
  LIBRARY_COPYRIGHT_RULES,
  LIBRARY_SOURCE_NOTE,
  LIBRARY_STORE_LEVEL_NAMES,
  type CandidateStatus,
  type LibraryAudience,
  type LibraryCandidateDto,
  type LibraryFormOptionsDto,
} from "@pvh/shared";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  CoverImage,
  Dialog,
  EmptyState,
  errorClass,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  Textarea,
  usePrompt,
  useToast,
} from "@/shared/ui";
import { approveCandidate, getFormOptions, getItem, getScoutStatus, listCandidates, previewCandidate, rejectCandidate } from "../api/library-api";
import { itemPath } from "./library-card";
import { LibraryItemForm } from "./library-item-form";
import { ScoutBudgetLine, ScoutRecentRuns, ScoutRequestButton, ScoutRequestDialog, ScoutRunBanner, useScoutPolling } from "./scout-requests";

// "Theo yêu cầu của <họ tên>: <ghi chú>" – chữ thường (React tự thoát), chỉ người duyệt thấy.
function RequestLabel({ request }: { request: LibraryCandidateDto["request"] }) {
  if (!request) return null;
  return (
    <p className="text-xs text-muted">
      Theo yêu cầu của <span className="font-medium text-foreground">{request.byName ?? "người dùng đã xoá"}</span>
      {request.note ? (
        <>
          : <q className="italic">{request.note}</q>
        </>
      ) : null}
    </p>
  );
}

const AUDIENCES: LibraryAudience[] = ["ALL", "GRADE", "CLASS", "TEACHERS_ONLY"];
const describe = (c: LibraryCandidateDto) =>
  [
    ...c.points.map((p) => `• ${p.text}${p.page ? ` (trang ${p.page})` : ""}`),
    ...(c.type === "EXAM" ? [c.answerKey === "OFFICIAL" ? "• Có đáp án chính thức đi kèm (tài liệu riêng)." : `• ${ANSWER_KEY_NONE_TEXT}.`] : []),
  ].join("\n");

// Bước 44: hàng chờ "Đề xuất từ trợ lý" (thủ thư, BGH). Đề xuất chưa duyệt không hiện ở đâu khác; duyệt phải mở nguồn gốc,
// xác nhận giấy phép và mức độ phù hợp (server kiểm lại), có thể sửa tên, mô tả, phân loại, đối tượng, danh mục.
// Bước 45: đầu trang có "Yêu cầu đề xuất thêm" (cùng trạng thái với danh sách nên PageHeader nằm trong component này),
// dải "Trợ lý đang tìm…" (hỏi trạng thái mỗi 5 giây khi có lượt chạy) và "Lượt tìm gần đây".
export function LibraryCandidates({ title, description }: { title: string; description: string }) {
  const toast = useToast();
  const [status, setStatus] = useState<CandidateStatus>("PENDING");
  const list = useData(listCandidates, status);
  const options = useData(getFormOptions, undefined);
  const scout = useData(getScoutStatus, undefined);
  const [reviewing, setReviewing] = useState<LibraryCandidateDto | null>(null);
  // Tài liệu đã đăng từ đề xuất: sửa thông tin, thêm/thay ảnh bìa bằng đúng form của Kho tài liệu.
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  // Lượt người này vừa gửi: xong thì báo (toast) và tải lại danh sách.
  const [watching, setWatching] = useState<string | null>(null);
  const [bannerHidden, setBannerHidden] = useState(false);
  const active = scout.data?.active ?? null;
  const { reload: reloadScout } = scout;
  const { reload: reloadList } = list;
  useScoutPolling(active, reloadScout);

  const finished = watching && scout.data && scout.data.active?.id !== watching ? scout.data.recent.find((r) => r.id === watching) : undefined;
  useEffect(() => {
    if (!finished || (finished.status !== "DONE" && finished.status !== "FAILED")) return;
    if (finished.status === "DONE" && finished.proposed > 0) toast.success(`Trợ lý đã đề xuất ${finished.proposed} tài liệu theo yêu cầu của bạn.`);
    else toast.info(finished.reason ?? "Trợ lý chưa tìm được tài liệu phù hợp. Lượt bấm đã được hoàn lại.");
    reloadList();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- đã báo xong lượt đang theo dõi
    setWatching(null);
  }, [finished, toast, reloadList]);

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        description={description}
        actions={
          <ScoutRequestButton
            status={scout.data}
            onOpen={() => {
              setRequesting(true);
            }}
          />
        }
      />
      {scout.error && <ErrorState message={scout.error} onRetry={reloadScout} />}
      {scout.data && <ScoutBudgetLine status={scout.data} />}
      {active && !bannerHidden && <ScoutRunBanner run={active} onHide={() => setBannerHidden(true)} />}
      {list.data && !list.data.scoutEnabled && (
        <Alert tone="info" title="Trợ lý tìm tài liệu đang tắt">
          Quản trị hệ thống bật ở trang Cấu hình (mục &quot;Bật trợ lý tìm tài liệu cho Thư viện số&quot;). Đề xuất cũ vẫn duyệt được.
        </Alert>
      )}
      <Tabs
        label="Trạng thái đề xuất"
        items={CANDIDATE_STATUSES.map((s) => ({ id: s, label: `${CANDIDATE_STATUS_NAMES[s]}${list.data ? ` (${list.data.counts[s]})` : ""}` }))}
        value={status}
        onChange={setStatus}
      />
      {list.error ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <Skeleton variant="lines" />
      ) : list.data.items.length === 0 ? (
        <EmptyState>
          {status === "PENDING" ? "Chưa có đề xuất nào chờ duyệt. Trợ lý tìm mỗi ngày một lần (khi được bật) ở các nguồn trong trang Nguồn tài liệu." : "Không có đề xuất nào."}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {list.data.items.map((c) => (
            <li key={c.id}>
              <CandidateCard
                candidate={c}
                onReview={status === "PENDING" ? () => setReviewing(c) : undefined}
                onEdit={c.libraryItemId ? () => setEditingItemId(c.libraryItemId) : undefined}
              />
            </li>
          ))}
        </ul>
      )}
      {reviewing && options.data && (
        <ReviewDialog
          candidate={reviewing}
          options={options.data}
          onClose={() => setReviewing(null)}
          onDone={() => {
            setReviewing(null);
            list.reload();
          }}
        />
      )}
      {editingItemId && options.data && (
        <EditItemDialog
          itemId={editingItemId}
          options={options.data}
          onClose={() => setEditingItemId(null)}
          onSaved={() => {
            setEditingItemId(null);
            list.reload();
          }}
        />
      )}
      {scout.data && <ScoutRecentRuns runs={scout.data.recent} />}
      {requesting && scout.data && (
        <ScoutRequestDialog
          status={scout.data}
          onClose={() => setRequesting(false)}
          onSent={(result) => {
            setRequesting(false);
            setWatching(result.runId);
            setBannerHidden(false);
            reloadScout();
          }}
        />
      )}
    </div>
  );
}

// Sửa tài liệu đã đăng từ đề xuất (thủ thư, BGH – library:manage sửa được mọi lúc, API kiểm lại quyền).
function EditItemDialog({
  itemId,
  options,
  onClose,
  onSaved,
}: {
  itemId: string;
  options: LibraryFormOptionsDto;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const item = useData(getItem, itemId);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={item.data ? `Sửa: ${item.data.title}` : "Sửa tài liệu"}
      description="Sửa thông tin, thêm hoặc thay ảnh bìa. Tài liệu đang đăng nên thay đổi hiện ngay trên Thư viện số."
    >
      {item.error ? (
        <ErrorState message={item.error} onRetry={item.reload} />
      ) : !item.data ? (
        <Skeleton variant="lines" />
      ) : (
        <LibraryItemForm
          bare
          options={options}
          item={item.data}
          onSaved={() => {
            toast.success("Đã lưu tài liệu");
            onSaved();
          }}
          onCancel={onClose}
        />
      )}
    </Dialog>
  );
}

function CandidateCard({ candidate: c, onReview, onEdit }: { candidate: LibraryCandidateDto; onReview?: () => void; onEdit?: () => void }) {
  return (
    <article className="space-y-2 rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold break-words">{c.title}</h3>
          <p className="text-xs text-muted">
            {CANDIDATE_TYPE_NAMES[c.type]} · {c.subjectName ?? "Chưa rõ môn"}
            {c.gradeLevel ? ` · Khối ${c.gradeLevel}` : ""} · {c.sourceName} ({c.sourceDomain}) · lấy lúc {formatDateTime(c.fetchedAt)}
          </p>
          <RequestLabel request={c.request} />
        </div>
        <div className="flex flex-wrap gap-1">
          <Badge tone={c.level === "FILE" ? "primary" : "neutral"}>{LIBRARY_STORE_LEVEL_NAMES[c.level]}</Badge>
          {c.type === "EXAM" && <Badge tone={c.answerKey === "OFFICIAL" ? "success" : "warning"}>{c.answerKey === "OFFICIAL" ? "Có đáp án chính thức" : ANSWER_KEY_NONE_TEXT}</Badge>}
          {c.scanned && <Badge tone="warning">Bản scan – không đọc được chữ</Badge>}
          <Badge tone={c.ageScore >= 80 ? "success" : "warning"}>Phù hợp lứa tuổi {c.ageScore}/100</Badge>
        </div>
      </div>
      <ul className="space-y-1 text-sm">
        {c.points.map((p, i) => (
          <li key={i}>
            {p.text}
            <span className="block text-xs text-muted">
              {p.page ? `Trang ${p.page}: ` : "Trang nguồn: "}
              <q className="italic">{p.quote}</q>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        Giấy phép: {c.license} · Lý do phù hợp: {c.ageReason}
        {c.droppedPoints > 0 && ` · ${c.droppedPoints} ý bị bỏ vì trích dẫn không khớp`}
      </p>
      {c.rejectReason && <p className="text-sm text-danger">Lý do từ chối: {c.rejectReason}</p>}
      <div className="flex flex-wrap gap-2">
        <a href={c.pageUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm underline">
          <ExternalLink aria-hidden className="size-4" /> Mở trang nguồn
        </a>
        {c.libraryItemSlug && (
          <Link href={itemPath(c.libraryItemSlug)} className="text-sm underline">
            Xem tài liệu đã đăng
          </Link>
        )}
        {onEdit && (
          <Button size="sm" variant="secondary" onClick={onEdit} className="ml-auto">
            Chỉnh sửa tài liệu
          </Button>
        )}
        {onReview && (
          <Button size="sm" onClick={onReview} className="ml-auto">
            Xem xét và duyệt
          </Button>
        )}
      </div>
    </article>
  );
}

function ReviewDialog({
  candidate: c,
  options,
  onClose,
  onDone,
}: {
  candidate: LibraryCandidateDto;
  options: LibraryFormOptionsDto;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const prompt = usePrompt();
  const [audience, setAudience] = useState<LibraryAudience>(c.audience);
  const [checks, setChecks] = useState({ openedSource: false, licenseOk: false, ageOk: false });
  const [cover, setCover] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = checks.openedSource && checks.licenseOk && checks.ageOk;

  async function open(part: "file" | "answer") {
    setError(null);
    try {
      const res = await previewCandidate(c.id, part);
      window.open(mediaSrc(res.url), "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function showCover() {
    setError(null);
    try {
      setCover(mediaSrc((await previewCandidate(c.id, "cover")).url));
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function approve(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim() || null;
    setBusy(true);
    setError(null);
    try {
      await approveCandidate(c.id, {
        checks,
        title: text("title") ?? c.title,
        description: text("description"),
        author: text("author"),
        publisher: text("publisher"),
        publishYear: text("publishYear") ? Number(text("publishYear")) : null,
        categoryId: String(data.get("categoryId")),
        subjectId: text("subjectId"),
        gradeLevel: text("gradeLevel") ? Number(text("gradeLevel")) : null,
        audience,
        gradeLevels: data.getAll("gradeLevels").map(Number),
        classIds: data.getAll("classIds").map(String),
        license: text("license") ?? c.license,
        allowDownload: data.get("allowDownload") === "on",
      });
      toast.success("Đã duyệt và đăng lên Thư viện số");
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    const reason = await prompt({
      title: "Từ chối đề xuất?",
      message: "Lý do được ghi lại và đưa cho trợ lý để không đề xuất lại tài liệu tương tự. Tệp đã tải về bị xoá.",
      label: "Lý do từ chối",
      kind: "textarea",
      required: true,
      minLength: 3,
      maxLength: 500,
      confirmLabel: "Từ chối",
      tone: "danger",
    });
    if (reason === null) return;
    setBusy(true);
    try {
      await rejectCandidate(c.id, reason);
      toast.success("Đã từ chối đề xuất");
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Duyệt đề xuất: ${c.title}`} size="lg" description={LIBRARY_SOURCE_NOTE}>
      <form id="approve-candidate" onSubmit={approve} className="space-y-4">
        <RequestLabel request={c.request} />
        <div className="grid gap-4 md:grid-cols-[180px_1fr]">
          <div className="space-y-2">
            <CoverImage src={cover} alt={cover ? `Bìa dự kiến: ${c.title}` : ""} label={c.hasCover ? "Bìa dự kiến" : "Ảnh thay thế"} className="aspect-[3/4] w-full rounded-xl border border-border" />
            {c.hasCover && !cover && (
              <Button size="sm" variant="secondary" onClick={showCover}>
                Xem bìa dự kiến
              </Button>
            )}
            {c.hasFile && (
              <Button size="sm" variant="secondary" onClick={() => open("file")}>
                Xem trước tệp{c.pages ? ` (${c.pages} trang)` : ""}
              </Button>
            )}
            {c.hasAnswerFile && (
              <Button size="sm" variant="secondary" onClick={() => open("answer")}>
                Xem đáp án chính thức
              </Button>
            )}
            <a href={c.pageUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-sm underline">
              <ExternalLink aria-hidden className="size-4" /> Mở trang nguồn gốc
            </a>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tên tài liệu" className="sm:col-span-2" required>
              {(p) => (
                <Input {...p} name="title" required maxLength={200} defaultValue={c.title} />
              )}
            </Field>
            <Field label="Danh mục" required>
              {(p) => (
                <Select {...p} name="categoryId" required defaultValue={options.categories[0]?.id}>
                  {options.categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.parentId ? `— ${cat.name}` : cat.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Môn học">
              {(p) => (
                <Select {...p} name="subjectId" defaultValue={c.subjectId ?? ""}>
                  <option value="">Không gắn môn</option>
                  {options.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Tác giả">
              {(p) => (
                <Input {...p} name="author" maxLength={200} defaultValue={c.author ?? ""} />
              )}
            </Field>
            <Field label="Nhà xuất bản / đơn vị ban hành">
              {(p) => (
                <Input {...p} name="publisher" maxLength={200} defaultValue={c.publisher ?? ""} />
              )}
            </Field>
            <Field label="Năm">
              {(p) => (
                <Input {...p} name="publishYear" type="number" min={1800} max={2200} defaultValue={c.publishYear ?? ""} />
              )}
            </Field>
            <Field label="Khối liên quan">
              {(p) => (
                <Select {...p} name="gradeLevel" defaultValue={c.gradeLevel ?? ""}>
                  <option value="">Không gắn khối</option>
                  {options.grades.map((g) => (
                    <option key={g} value={g}>
                      Khối {g}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Mô tả (mặc định: các ý đã kiểm trích dẫn)" className="sm:col-span-2">
              {(p) => (
                <Textarea {...p} name="description" rows={5} maxLength={5000} defaultValue={describe(c)} />
              )}
            </Field>
            <Field label="Giấy phép, xuất xứ" className="sm:col-span-2" required>
              {(p) => (
                <Input {...p} name="license" required minLength={5} maxLength={500} defaultValue={c.license} />
              )}
            </Field>
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Ai được xem</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {AUDIENCES.map((a) => (
              <label key={a} className="flex items-center gap-1">
                <input type="radio" checked={audience === a} onChange={() => setAudience(a)} />
                {LIBRARY_AUDIENCE_NAMES[a]}
              </label>
            ))}
          </div>
          {audience === "GRADE" && (
            <div className="flex flex-wrap gap-3 text-sm">
              {options.grades.map((g) => (
                <label key={g} className="flex items-center gap-1">
                  <input type="checkbox" name="gradeLevels" value={g} defaultChecked={c.gradeLevels.includes(g)} />
                  Khối {g}
                </label>
              ))}
            </div>
          )}
          {audience === "CLASS" && (
            <div className="flex max-h-40 flex-wrap gap-3 overflow-auto text-sm">
              {options.classes.map((cl) => (
                <label key={cl.id} className="flex items-center gap-1">
                  <input type="checkbox" name="classIds" value={cl.id} />
                  {cl.name}
                </label>
              ))}
            </div>
          )}
          {c.level === "FILE" && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="allowDownload" />
              Cho phép tải về (mặc định chỉ đọc trong trang)
            </label>
          )}
        </fieldset>

        <fieldset className="space-y-1 rounded-xl border border-warning/40 p-3">
          <legend className="px-1 text-sm font-semibold">Danh sách kiểm (bắt buộc)</legend>
          <p className="text-xs text-muted">
            {c.level === "FILE" ? LIBRARY_COPYRIGHT_RULES.file : LIBRARY_COPYRIGHT_RULES.link} {LIBRARY_COPYRIGHT_RULES.never}
          </p>
          <Checkbox label="Tôi đã mở trang nguồn gốc và đối chiếu thông tin" checked={checks.openedSource} onChange={(e) => setChecks({ ...checks, openedSource: e.target.checked })} />
          <Checkbox
            label={`Giấy phép của nguồn cho phép ${c.level === "FILE" ? "lưu tệp" : "liên kết"} như mức đã chọn`}
            checked={checks.licenseOk}
            onChange={(e) => setChecks({ ...checks, licenseOk: e.target.checked })}
          />
          <Checkbox label="Nội dung phù hợp với học sinh THPT" checked={checks.ageOk} onChange={(e) => setChecks({ ...checks, ageOk: e.target.checked })} />
        </fieldset>

        {error && <p className={errorClass}>{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button variant="danger" disabled={busy} onClick={reject}>
            Từ chối
          </Button>
          <Button type="submit" disabled={!ready} loading={busy}>
            Duyệt và đăng
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
