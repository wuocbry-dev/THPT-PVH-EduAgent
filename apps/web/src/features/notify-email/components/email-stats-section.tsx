"use client";

import { ROLE_NAMES, type Role } from "@pvh/shared";
import { useData } from "@/shared/lib/use-data";
import { ErrorState, Skeleton, Table } from "@/shared/ui";
import { getEmailStats } from "../api/notify-email-api";

// Bước 43 – số liệu email thông báo trên trang tổng quan hệ thống: chỉ số lượng, không bao giờ có địa chỉ email.
export function EmailStatsSection() {
  const { data, error, reload } = useData(getEmailStats, undefined);
  return (
    <section aria-labelledby="email-thong-bao" className="space-y-2">
      <h2 id="email-thong-bao" className="text-lg font-semibold">
        Email thông báo hôm nay
      </h2>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              ["Đã gửi", `${data.today.sent}/${data.dailyMax}`, data.today.sent >= data.dailyMax],
              ["Lỗi", String(data.today.failed), data.today.failed > 0],
              ["Đang chờ", String(data.today.queued), false],
              ["Dời vì giờ yên lặng", String(data.today.deferred), false],
              ["Bỏ qua", String(data.today.skipped), false],
            ].map(([label, value, alert]) => (
              <div key={String(label)} className="rounded-xl border border-border bg-surface p-3">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className={`text-xl font-semibold tabular-nums ${alert ? "text-danger" : ""}`}>{value}</dd>
              </div>
            ))}
          </dl>
          <Table>
            <thead>
              <tr className="border-b border-border text-muted">
                <th className="py-1 pr-3 font-normal">Vai trò</th>
                <th className="py-1 text-right font-normal">Đã xác minh email / tổng tài khoản đang dùng</th>
              </tr>
            </thead>
            <tbody>
              {data.verifiedByRole.map((r) => (
                <tr key={r.role} className="border-b border-border">
                  <td className="py-1 pr-3">{ROLE_NAMES[r.role as Role] ?? r.role}</td>
                  <td className="py-1 text-right tabular-nums">
                    {r.verified}/{r.total}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="text-xs text-muted">
            {data.paused > 0 ? `${data.paused} tài khoản đang tạm ngừng nhận email vì hộp thư báo lỗi nhiều lần. ` : ""}
            Bật/tắt email thông báo, trần gửi mỗi phút/ngày và giờ yên lặng ở Cấu hình (mục mail.*, notify.*).
          </p>
        </>
      )}
    </section>
  );
}
