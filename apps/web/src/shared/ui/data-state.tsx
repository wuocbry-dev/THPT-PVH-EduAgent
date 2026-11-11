import { RotateCw, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert } from "./alert";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { Skeleton } from "./skeleton";

// Lỗi tải dữ liệu: nói rõ chuyện gì, có nút Thử lại. Không làm trắng trang.
export function ErrorState({ message, onRetry, className }: { message?: ReactNode; onRetry?: () => void; className?: string }) {
  return (
    <Alert
      tone="danger"
      title="Không tải được dữ liệu"
      className={className}
      action={
        onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RotateCw className="size-4" aria-hidden />
            Thử lại
          </Button>
        )
      }
    >
      {message ?? "Kiểm tra kết nối mạng rồi thử lại."}
    </Alert>
  );
}

// Bốn trạng thái của một danh sách/khối dữ liệu ở một chỗ (thành công thì báo bằng toast ở nơi thao tác):
// - đang tải và chưa có dữ liệu → khung chờ (Skeleton);
// - lỗi → ErrorState có nút Thử lại (nếu đã có dữ liệu cũ thì vẫn hiện dữ liệu, lỗi nằm trên);
// - rỗng → EmptyState có hướng dẫn + nút hành động tiếp theo;
// - còn lại → nội dung.
export function DataState({
  loading = false,
  error,
  onRetry,
  empty = false,
  emptyTitle,
  emptyText,
  emptyIcon,
  emptyAction,
  skeleton = "lines",
  skeletonLines,
  hasData,
  children,
}: {
  loading?: boolean;
  error?: ReactNode;
  onRetry?: () => void;
  empty?: boolean;
  emptyTitle?: ReactNode;
  emptyText?: ReactNode;
  emptyIcon?: LucideIcon;
  emptyAction?: ReactNode;
  skeleton?: "lines" | "table" | "tiles";
  skeletonLines?: number;
  // Đã có dữ liệu từ lần tải trước (đang tải lại): giữ nội dung, không chớp khung chờ. Mặc định = !empty.
  hasData?: boolean;
  children?: ReactNode;
}) {
  const showingData = hasData ?? !empty;
  if (error && !showingData) return <ErrorState message={error} onRetry={onRetry} />;
  if (loading && !showingData) return <Skeleton variant={skeleton} lines={skeletonLines ?? (skeleton === "tiles" ? 4 : skeleton === "table" ? 5 : 3)} />;
  if (empty && !loading)
    return (
      <EmptyState title={emptyTitle} icon={emptyIcon} action={emptyAction}>
        {emptyText}
      </EmptyState>
    );
  return (
    <>
      {error && <ErrorState message={error} onRetry={onRetry} className="mb-3" />}
      {children}
    </>
  );
}
