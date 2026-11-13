"use client";

import type { RolloverStatusDto } from "@pvh/shared";
import { formatDateTime } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, DataState, EmptyState, Section } from "@/shared/ui";
import { getRolloverStatus } from "../api/rollover-api";

// Trạng thái lần chuyển năm học gần nhất. BGH thấy thêm số lượng và nút hoàn tác (trong 24 giờ, khi chưa có dữ liệu mới).
export function RolloverStatusPanel({ status, onUndo, busy }: { status: RolloverStatusDto; onUndo?: () => void; busy?: boolean }) {
  const r = status.latest;
  if (!r) return <EmptyState title="Chưa chuyển năm học lần nào">Năm học hiện hành: {status.currentYear?.name ?? "chưa có"}.</EmptyState>;
  const s = r.summary;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>
          Chuyển từ năm học <strong>{r.fromYearName}</strong> sang <strong>{r.toYearName}</strong> lúc {formatDateTime(r.performedAt)}
          {r.performedByName ? ` (${r.performedByName})` : ""}.
        </span>
        {r.undoneAt ? <Badge tone="warning">Đã hoàn tác lúc {formatDateTime(r.undoneAt)}</Badge> : <Badge tone="success">Đang có hiệu lực</Badge>}
      </div>
      {s && (
        <dl className="grid gap-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
          {[
            ["Lên lớp", s.promote],
            ["Ở lại lớp", s.repeat],
            ["Chờ xếp lớp", s.pending],
            ["Ra trường", s.graduate],
            ["Không đưa sang", s.left],
            ["Xếp khác lớp gợi ý", s.reassigned],
            ["Lớp năm mới", s.classes],
            ["Phân công gợi ý", s.assignments],
            ["Định mức theo khối", s.gradeQuotas],
            ["Ghi đè theo lớp", s.overrides],
          ].map(([label, n]) => (
            <div key={label} className="rounded-xl border border-border px-3 py-2">
              <dt className="text-muted">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{n}</dd>
            </div>
          ))}
        </dl>
      )}
      {!r.undoneAt && onUndo && (
        <div className="space-y-2">
          {r.canUndo ? (
            <Alert tone="warning" title={`Hoàn tác được đến ${formatDateTime(r.undoUntil)}`}>
              Hoàn tác xoá lớp, học sinh trong lớp, định mức và phân công gợi ý của năm học {r.toYearName}, đặt lại năm học {r.fromYearName} làm hiện hành và mở
              lại tài khoản học sinh ra trường đã bị khoá.
            </Alert>
          ) : (
            <Alert tone="info" title="Không hoàn tác được nữa">
              <ul className="list-disc pl-5">
                {r.undoBlockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </Alert>
          )}
          {r.canUndo && (
            <Button variant="danger" onClick={onUndo} disabled={busy}>
              Hoàn tác chuyển năm học
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// Trang ADMIN (nhóm Dữ liệu trường): chỉ trạng thái lần chuyển; việc chuyển năm do Ban giám hiệu thực hiện.
export function RolloverAdminStatus() {
  const status = useData(getRolloverStatus, undefined);
  return (
    <Section title="Chuyển năm học" description="Kết thúc năm học và chuyển sang năm mới do Ban giám hiệu thực hiện (bước xếp học sinh dùng kết quả cuối năm).">
      <DataState loading={!status.data && !status.error} error={status.error} onRetry={status.reload} hasData={!!status.data}>
        {status.data && (
          <div className="space-y-3">
            <p className="text-sm">Năm học hiện hành: {status.data.currentYear?.name ?? "chưa có"}.</p>
            <RolloverStatusPanel status={status.data} />
            <p className="text-sm text-muted">Do Ban giám hiệu thực hiện ở cổng Ban giám hiệu, mục Kết thúc năm học.</p>
          </div>
        )}
      </DataState>
    </Section>
  );
}
