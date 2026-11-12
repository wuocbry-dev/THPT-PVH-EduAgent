"use client";

import { ENROLLMENT_STATUS_NAMES } from "@pvh/shared";

import { formatIsoDay } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { Button, DataState, Dialog, Table } from "@/shared/ui";
import { getStudentHistory } from "../api/academic-api";

// Lịch sử trong lớp của một học sinh (bước 33): trạng thái hiện tại và các lần chuyển lớp (mới nhất trước).
// Dùng ở trang Học vụ (BGH/quản trị) và trang Lớp chủ nhiệm.
export function StudentHistoryDialog({ userId, fullName, onClose }: { userId: string; fullName: string; onClose: () => void }) {
  const history = useData(getStudentHistory, userId);
  const h = history.data;
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`Lịch sử học tập: ${fullName}`}
      footer={
        <Button variant="secondary" onClick={onClose} data-autofocus>
          Đóng
        </Button>
      }
    >
      <DataState loading={!h} error={history.error} onRetry={history.reload} skeleton="table">
        {h && (
          <div className="space-y-3 text-sm">
            <p>
              Lớp hiện tại: <strong>{h.className ?? "chưa xếp lớp"}</strong>
              {h.enrollmentStatus && (
                <>
                  {" "}
                  · {ENROLLMENT_STATUS_NAMES[h.enrollmentStatus]}
                  {h.leftAt ? ` từ ${formatIsoDay(h.leftAt)}` : ""}
                </>
              )}
            </p>
            {h.enrollmentNote && <p className="text-muted">Lý do: {h.enrollmentNote}</p>}
            {h.transfers.length === 0 ? (
              <p className="text-muted">Em chưa chuyển lớp lần nào.</p>
            ) : (
              <Table dense>
                <thead className="border-b border-border">
                  <tr>
                    <th className="px-2 py-2">Ngày</th>
                    <th className="px-2 py-2">Năm học</th>
                    <th className="px-2 py-2">Từ lớp</th>
                    <th className="px-2 py-2">Sang lớp</th>
                    <th className="px-2 py-2">Lý do</th>
                    <th className="px-2 py-2">Người thực hiện</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {h.transfers.map((t) => (
                    <tr key={t.id}>
                      <td className="px-2 py-1.5 whitespace-nowrap tabular-nums">{formatIsoDay(t.effectiveDate)}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">{t.schoolYearName}</td>
                      <td className="px-2 py-1.5">{t.fromClassName}</td>
                      <td className="px-2 py-1.5">{t.toClassName}</td>
                      <td className="px-2 py-1.5">{t.reason ?? <span className="text-muted">—</span>}</td>
                      <td className="px-2 py-1.5">{t.performedByName ?? <span className="text-muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        )}
      </DataState>
    </Dialog>
  );
}
