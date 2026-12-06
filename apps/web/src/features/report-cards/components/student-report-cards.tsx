"use client";

import {
  REPORT_ACK_COMMENT_MAX,
  REPORT_PERIOD_KIND_NAMES,
  REPORT_PRINT_HINT,
  REPORT_RELATION_NAMES,
  REPORT_RELATIONS,
  type MyReportCardDto,
  type ReportRelation,
} from "@pvh/shared";
import { useCallback, useState } from "react";
import { PastYearNote, YearPicker } from "@/features/scores";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, DataState, EmptyState, errorClass, Select, Textarea, useConfirm, useToast } from "@/shared/ui";
import { ackMyReportCard, getMyReportCard, listMyReportCards } from "../api/report-cards-api";
import { PrintReportCards } from "./print-report-cards";
import { ReportCardSheet } from "./report-card-sheet";

const loadCard = (periodId: string) => (periodId ? getMyReportCard(periodId) : Promise.resolve(null));

// Khung xác nhận đã xem: chọn "Tôi là", ý kiến (tuỳ chọn). Hệ thống ghi giờ và câu xác nhận; GVCN thấy "xác nhận từ tài khoản của em".
function AckForm({ card, onDone }: { card: MyReportCardDto; onDone: (next: MyReportCardDto) => void }) {
  const ask = useConfirm();
  const toast = useToast();
  const [relation, setRelation] = useState<ReportRelation>("MOTHER");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const ok = await ask({
      title: "Xác nhận đã xem phiếu?",
      message: `Ghi nhận: ${REPORT_RELATION_NAMES[relation]} của học sinh ${card.data.student.fullName} đã xem phiếu liên lạc ${card.data.period.name}. Mỗi phiếu chỉ xác nhận một lần.`,
      confirmLabel: "Xác nhận",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const next = await ackMyReportCard(card.data.period.id, { relation, comment: comment.trim() || null, version: card.version });
      toast.success("Đã xác nhận. Cảm ơn quý phụ huynh.");
      onDone(next);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Xác nhận đã xem phiếu" className="space-y-3 rounded-2xl border border-primary-soft-border bg-primary-soft p-4">
      <h2 className="font-semibold text-navy">Xác nhận đã xem phiếu</h2>
      {card.previousAck && (
        <Alert tone="info">Phiếu đã cập nhật lúc {formatDateTime(card.sentAt)}, mời xem lại và xác nhận lại (lần trước: {card.previousAck.sentence}).</Alert>
      )}
      <label className="block space-y-1 text-sm">
        <span className="block">Tôi là</span>
        <Select value={relation} onChange={(e) => setRelation(e.target.value as ReportRelation)} className="w-auto">
          {REPORT_RELATIONS.map((r) => (
            <option key={r} value={r}>
              {REPORT_RELATION_NAMES[r]}
            </option>
          ))}
        </Select>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="block">Ý kiến gửi giáo viên chủ nhiệm (tuỳ chọn)</span>
        <Textarea rows={3} maxLength={REPORT_ACK_COMMENT_MAX} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      {error && <p className={errorClass}>{error}</p>}
      <Button onClick={() => void submit()} disabled={busy}>
        Xác nhận đã xem phiếu
      </Button>
    </section>
  );
}

// Trang "Phiếu liên lạc" của học sinh (bước 53): cha mẹ xem bằng tài khoản của con, in/lưu PDF, xác nhận đã xem.
export function StudentReportCards() {
  const [yearId, setYearId] = useState("");
  const list = useData(listMyReportCards, yearId);
  const [pick, setPick] = useState<string | null>(null);
  const periodId = pick ?? list.data?.items[0]?.periodId ?? "";
  const card = useData(loadCard, periodId);
  const [printing, setPrinting] = useState(false);
  const donePrinting = useCallback(() => setPrinting(false), []);
  const current = card.data;
  const year = list.data?.years.find((y) => y.id === list.data?.schoolYearId);

  return (
    <DataState loading={!list.data && !list.error} error={list.error} onRetry={list.reload} hasData={!!list.data}>
      {list.data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <YearPicker years={list.data.years} value={yearId} onChange={(y) => (setYearId(y), setPick(null))} />
            {list.data.items.length > 0 && (
              <label className="space-y-1 text-sm">
                <span className="block">Đợt</span>
                <Select value={periodId} onChange={(e) => setPick(e.target.value)} className="w-auto">
                  {list.data.items.map((i) => (
                    <option key={i.periodId} value={i.periodId}>
                      {i.name} – {i.semesterName} ({REPORT_PERIOD_KIND_NAMES[i.kind]}){i.acked ? "" : " · chưa xác nhận"}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>
          {year && <PastYearNote closed={year.closed} yearName={year.name} />}
          {list.data.items.length === 0 ? (
            <EmptyState>Chưa có phiếu liên lạc nào. Khi giáo viên chủ nhiệm gửi phiếu, em sẽ nhận thông báo trên cổng.</EmptyState>
          ) : (
            <DataState loading={!current && !card.error} error={card.error} onRetry={card.reload} skeleton="table" hasData={!!current}>
              {current && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {current.ack ? <Badge tone="success">Đã xác nhận</Badge> : <Badge tone="warning">Chưa xác nhận</Badge>}
                    {current.version > 1 && <span className="text-sm text-muted">Cập nhật lúc {formatDateTime(current.sentAt)}</span>}
                    <Button variant="secondary" onClick={() => setPrinting(true)}>
                      In / lưu PDF
                    </Button>
                  </div>
                  <p className="text-xs text-muted">
                    {REPORT_PRINT_HINT} Đợt {formatDate(current.data.period.fromDate)} – {formatDate(current.data.period.toDate)}.
                  </p>
                  <ReportCardSheet data={current.data} version={current.version} sentAt={current.sentAt} ack={current.ack} />
                  {current.ack ? (
                    <Alert tone="success" title="Đã xác nhận đã xem">
                      {current.ack.sentence}
                    </Alert>
                  ) : (
                    !year?.closed && <AckForm key={`${current.periodId}:${current.version}`} card={current} onDone={() => (card.reload(), list.reload())} />
                  )}
                  <PrintReportCards cards={printing ? [current] : null} onDone={donePrinting} />
                </div>
              )}
            </DataState>
          )}
        </div>
      )}
    </DataState>
  );
}
