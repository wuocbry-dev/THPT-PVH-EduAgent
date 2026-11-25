"use client";

import { BACKUP_STATUS_NAMES, type BackupDto, type BackupStatus } from "@pvh/shared";
import { DatabaseBackup, Download } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { errorText, useData } from "@/shared/lib/use-data";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { Alert, Badge, Button, DataState, EmptyState, Section, Table, usePrompt, useToast, type BadgeTone } from "@/shared/ui";
import { backupNow, getBackups, getMe, requestDownload } from "../api/backup-api";

const STATUS_TONE: Record<BackupStatus, BadgeTone> = { RUNNING: "primary", SUCCESS: "success", FAILED: "danger" };

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "–";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("vi-VN")} KB`;
}

// Trang Sao lưu dữ liệu của cổng /admin (bước 32). Không có nút khôi phục: khôi phục làm tay theo hướng dẫn (quá nguy hiểm
// để bấm trên web). Tải về phải nhập lại mật khẩu; URL tải chỉ dùng ngay, không lưu lại.
export function BackupManager() {
  const base = usePortalBase();
  const data = useData(getBackups, undefined);
  const me = useData(getMe, undefined);
  const promptFor = usePrompt();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canManage = me.data?.permissions.includes("setting:manage") ?? false;
  const running = data.data?.items.some((b) => b.status === "RUNNING") ?? false;

  // Đang có lượt chạy thì tự tải lại mỗi 3 giây cho tới khi xong.
  const { reload } = data;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [running, reload]);

  async function onBackupNow() {
    setBusy(true);
    setError(null);
    try {
      await backupNow();
      toast.success("Đã bắt đầu sao lưu. Trang tự cập nhật khi xong.");
      reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function onDownload(b: BackupDto) {
    const password = await promptFor({
      title: "Tải bản sao lưu",
      message: "Tệp đã mã hoá; chỉ giải mã được bằng BACKUP_ENCRYPTION_KEY trong .env của máy chủ. Liên kết tải hết hạn sau 5 phút.",
      label: "Mật khẩu của bạn",
      kind: "password",
      required: true,
      confirmLabel: "Tải về",
    });
    if (!password) return;
    setError(null);
    try {
      const link = await requestDownload(b.id, password);
      const a = document.createElement("a");
      a.href = mediaSrc(link.url);
      a.download = link.filename;
      a.rel = "noopener";
      a.click();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const d = data.data;
  return (
    <div className="space-y-6">
      {error && (
        <Alert tone="danger" title="Không thực hiện được">
          {error}
        </Alert>
      )}
      <DataState loading={!d} error={data.error} onRetry={reload} hasData={!!d}>
        {d && (
          <>
            {!d.enabled ? (
              <Alert tone="warning" title="Sao lưu tự động đang tắt">
                Đặt <code>BACKUP_ENABLED=true</code> và <code>BACKUP_ENCRYPTION_KEY</code> trong .env của API rồi khởi động lại máy chủ.
              </Alert>
            ) : d.stale ? (
              <Alert tone="danger" title="Sao lưu đang quá hạn">
                {d.lastSuccessAt
                  ? `Bản thành công gần nhất lúc ${formatDateTime(d.lastSuccessAt)}, đã hơn 26 giờ.`
                  : "Chưa có bản sao lưu nào thành công."}{" "}
                Kiểm tra lỗi ở danh sách bên dưới hoặc bấm Sao lưu ngay.
              </Alert>
            ) : null}

            <Section title="Tình trạng">
              <dl className="grid gap-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted">Lịch tự động</dt>
                  <dd className="mt-1 font-medium">
                    {d.enabled ? `Mỗi đêm lúc ${d.time}` : "Đang tắt"}{" "}
                    <Link href={`${base}/cau-hinh?muc=he-thong`} className="text-primary underline-offset-2 hover:underline">
                      (đổi giờ)
                    </Link>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Bản thành công gần nhất</dt>
                  <dd className="mt-1 font-medium">{d.lastSuccessAt ? formatDateTime(d.lastSuccessAt) : "Chưa có"}</dd>
                </div>
                <div>
                  <dt className="text-muted">Nơi lưu</dt>
                  <dd className="mt-1 font-medium">{d.storage === "r2" ? "Kho R2 riêng tư (mã hoá)" : "Thư mục riêng tư trên máy chủ (mã hoá)"}</dd>
                </div>
              </dl>
              {canManage && (
                <div className="mt-4">
                  <Button onClick={onBackupNow} disabled={busy || running} loading={busy}>
                    <DatabaseBackup className="size-4" aria-hidden />
                    {running ? "Đang sao lưu…" : "Sao lưu ngay"}
                  </Button>
                </div>
              )}
            </Section>

            <Section title="Các bản sao lưu">
              {d.items.length === 0 ? (
                <EmptyState icon={DatabaseBackup} title="Chưa có bản sao lưu nào">
                  {canManage ? "Bấm Sao lưu ngay để tạo bản đầu tiên." : "Bản đầu tiên sẽ chạy tự động theo lịch."}
                </EmptyState>
              ) : (
                <Table>
                  <thead className="border-b border-border">
                    <tr>
                      <th className="py-2 pr-4">Bắt đầu</th>
                      <th className="py-2 pr-4">Trạng thái</th>
                      <th className="py-2 pr-4">Kích hoạt</th>
                      <th className="py-2 pr-4 text-right">Dung lượng</th>
                      <th className="py-2">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {d.items.map((b) => (
                      <tr key={b.id} className="align-top">
                        <td className="py-2 pr-4 whitespace-nowrap">{formatDateTime(b.startedAt)}</td>
                        <td className="py-2 pr-4">
                          <Badge tone={b.deleted ? "neutral" : STATUS_TONE[b.status]}>{b.deleted ? "Đã xoá (quá hạn giữ)" : BACKUP_STATUS_NAMES[b.status]}</Badge>
                          {b.error && <p className="mt-1 max-w-md text-xs text-danger">{b.error}</p>}
                        </td>
                        <td className="py-2 pr-4">{b.trigger === "manual" ? `Chạy tay${b.triggeredByName ? ` · ${b.triggeredByName}` : ""}` : "Tự động"}</td>
                        <td className="num py-2 pr-4 text-right">{formatBytes(b.sizeBytes)}</td>
                        <td className="py-2">
                          {canManage && b.status === "SUCCESS" && !b.deleted && (
                            <Button size="sm" variant="secondary" onClick={() => onDownload(b)}>
                              <Download className="size-4" aria-hidden />
                              Tải về
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Section>

            <Alert tone="info" title="Khôi phục dữ liệu">
              Không có nút khôi phục trên web. Khôi phục làm tay theo tài liệu <code>docs/09-sao-luu-khoi-phuc.md</code>: tải bản, giải mã bằng{" "}
              <code>pnpm --filter api db:backup-decrypt</code>, rồi <code>pg_restore</code> vào một CSDL mới. Mất khoá mã hoá là mất bản sao lưu.
            </Alert>
          </>
        )}
      </DataState>
    </div>
  );
}
