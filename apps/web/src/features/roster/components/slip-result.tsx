"use client";

import type { AccountSlipDto } from "@pvh/shared";
import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Alert, Button } from "@/shared/ui";
import { SlipSheet } from "./slip-sheet";

const subscribe = () => () => undefined;

// Phiếu vừa phát hành + nút In (bước 48, dùng chung cho nhập danh sách, thêm học sinh vào lớp, in phiếu cả lớp, Người dùng).
// Khi in chỉ ra phiếu: một bản sao gắn thẳng vào <body> (data-print-slips), CSS in ẩn mọi thứ khác (kể cả hộp thoại đang mở).
export function SlipResult({ slips, onClose, intro }: { slips: AccountSlipDto[]; onClose?: () => void; intro?: string }) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  if (slips.length === 0) return null;
  return (
    <section className="space-y-3" aria-label="Phiếu tài khoản vừa cấp">
      <Alert tone="warning">
        <strong>Mã kích hoạt chỉ hiện một lần ngay bây giờ</strong> và không xem lại được. {intro ?? ""} Hãy in phiếu hoặc lưu thành PDF
        trước khi đóng; mất phiếu thì cấp lại mã.
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => window.print()}>In {slips.length} phiếu</Button>
        {onClose && (
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
        )}
      </div>
      <SlipSheet slips={slips} />
      {mounted &&
        createPortal(
          <div data-print-slips className="hidden print:block">
            <SlipSheet slips={slips} />
          </div>,
          document.body,
        )}
    </section>
  );
}
