import type { RosterMarkDto } from "@pvh/shared";

import { formatIsoDay } from "@/shared/lib/format";

const LEFT_LABEL = { DROPPED: "Đã nghỉ học", TRANSFERRED_OUT: "Đã chuyển trường", GRADUATED: "Đã ra trường", STUDYING: "" } as const;

// Nhãn cho học sinh không còn học ở lớp đang xem (bước 33): dòng vẫn hiện để giữ lịch sử điểm, nhưng không tính vào sĩ số,
// tiến độ, thống kê của lớp. Chữ nói rõ trạng thái, không chỉ dựa vào màu.
export function rosterMarkText(mark: RosterMarkDto): string {
  const parts: string[] = [];
  if (mark.leftStatus) parts.push(`${LEFT_LABEL[mark.leftStatus]}${mark.leftAt ? ` từ ${formatIsoDay(mark.leftAt)}` : ""}`);
  if (mark.movedToClassName) parts.push(`đã chuyển sang lớp ${mark.movedToClassName}`);
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function RosterMark({ mark }: { mark: RosterMarkDto | null }) {
  if (!mark) return null;
  return <span className="block text-xs text-muted">{rosterMarkText(mark)}</span>;
}
