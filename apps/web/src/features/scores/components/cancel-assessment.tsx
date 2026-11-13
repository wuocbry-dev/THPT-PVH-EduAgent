"use client";

import type { AssessmentDto } from "@pvh/shared";
import { useState } from "react";
import { errorText } from "@/shared/lib/use-data";
import { Badge, Button, useConfirm, usePrompt, useToast } from "@/shared/ui";
import { cancelAssessment, getCancelPreview, restoreAssessment } from "../api/scores-api";

// Bước 36: huỷ đợt thi tạo nhầm. Trước khi huỷ, hộp xác nhận cho thấy số em có điểm và tác động lên tổng kết đã chốt
// (số em đổi xếp loại / kết quả cuối năm, số em thành "chưa đủ dữ liệu"). Đã công bố thì chỉ BGH huỷ, lý do bắt buộc.
export function CancelAssessmentButton({ assessment, onDone, onError }: { assessment: AssessmentDto; onDone: () => void; onError: (message: string) => void }) {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function onClick() {
    setBusy(true);
    try {
      const p = await getCancelPreview(assessment.id);
      const impact = [
        `${p.studentsWithScores} học sinh có điểm trong đợt; điểm và lịch sử vẫn giữ để tra cứu nhưng không còn tính vào điểm trung bình, xếp loại, tiến độ, thống kê.`,
        p.finalizedStudents > 0
          ? `Tổng kết đã chốt sẽ tự tính lại cho ${p.finalizedStudents} em: ${p.changedResults} em đổi xếp loại học tập hoặc kết quả cuối năm, ${p.becomeInsufficient} em thành "chưa đủ dữ liệu".${
              p.publishedResults > 0 ? ` ${p.publishedResults} em đã được công bố tổng kết sẽ nhận thông báo (không kèm kết quả).` : ""
            }`
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      let reason: string | undefined;
      if (p.published) {
        const r = await promptFor({
          title: `Huỷ đợt ${assessment.code}?`,
          message: impact,
          label: "Lý do huỷ (bắt buộc vì đợt đã công bố)",
          kind: "textarea",
          required: true,
          maxLength: 300,
          confirmLabel: "Huỷ đợt",
          tone: "danger",
        });
        if (!r) return;
        reason = r;
      } else if (!(await ask({ title: `Huỷ đợt ${assessment.code}?`, message: impact, confirmLabel: "Huỷ đợt", tone: "danger" }))) {
        return;
      }
      await cancelAssessment(assessment.id, reason);
      toast.success(`Đã huỷ đợt ${assessment.code}.`);
      onDone();
    } catch (err) {
      onError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void onClick()}>
      Huỷ đợt
    </Button>
  );
}

// Khôi phục đợt đã huỷ (chỉ BGH, có lý do): tổng kết đã chốt tính lại như trước khi huỷ.
export function RestoreAssessmentButton({ assessment, onDone, onError }: { assessment: AssessmentDto; onDone: () => void; onError: (message: string) => void }) {
  const promptFor = usePrompt();
  const toast = useToast();
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={async () => {
        const reason = await promptFor({ title: `Khôi phục đợt ${assessment.code}?`, label: "Lý do khôi phục", kind: "textarea", required: true, maxLength: 300, confirmLabel: "Khôi phục" });
        if (!reason) return;
        try {
          await restoreAssessment(assessment.id, reason);
          toast.success(`Đã khôi phục đợt ${assessment.code}.`);
          onDone();
        } catch (err) {
          onError(errorText(err));
        }
      }}
    >
      Khôi phục đợt
    </Button>
  );
}

export function CancelledBadge({ assessment }: { assessment: Pick<AssessmentDto, "status" | "cancelReason"> }) {
  if (assessment.status !== "CANCELLED") return null;
  return (
    <Badge tone="danger" title={assessment.cancelReason ?? undefined}>
      Đã huỷ{assessment.cancelReason ? `: ${assessment.cancelReason}` : ""}
    </Badge>
  );
}
