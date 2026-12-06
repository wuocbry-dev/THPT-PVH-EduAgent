"use client";

import type { ReportCardDto } from "@pvh/shared";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ReportCardSheet } from "./report-card-sheet";

const subscribe = () => () => undefined;

// In phiếu (bước 53, theo cách SlipResult): bản sao gắn thẳng vào <body> (data-print-report-cards); CSS in ẩn mọi thứ khác
// (kể cả hộp thoại đang mở). Khổ A4 dọc, mỗi em một trang, chữ chìm tên trường, chân trang "Bản in lúc …, phiên bản N".
// `cards` khác null thì gắn bản in và mở hộp in của trình duyệt; in xong gọi onDone.
export function PrintReportCards({ cards, onDone }: { cards: ReportCardDto[] | null; onDone: () => void }) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const [printedAt, setPrintedAt] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (!cards || cards.length === 0) return;
    const after = () => onDone();
    window.addEventListener("afterprint", after, { once: true });
    // Chờ trình duyệt vẽ bản in rồi mới mở hộp in.
    const id = requestAnimationFrame(() => {
      setPrintedAt(new Date().toISOString());
      requestAnimationFrame(() => window.print());
    });
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("afterprint", after);
    };
  }, [cards, onDone]);
  if (!mounted || !cards || cards.length === 0) return null;
  return createPortal(
    <div data-print-report-cards className="hidden print:block">
      {cards.map((c) => (
        <ReportCardSheet key={`${c.studentId}:${c.version}`} data={c.data} version={c.version} sentAt={c.sentAt} print printedAt={printedAt} />
      ))}
    </div>,
    document.body,
  );
}
