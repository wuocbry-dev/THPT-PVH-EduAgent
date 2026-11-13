import type { RolloverElectiveDto } from "@pvh/shared";

const dec = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");

// ĐTB cả năm các môn lựa chọn (theo bản tổng kết); môn dưới mốc in đậm kèm chữ "dưới mốc" (không chỉ dựa vào màu).
export function ElectivesText({ electives, below }: { electives: RolloverElectiveDto[]; below: number }) {
  if (electives.length === 0) return <span className="text-muted">–</span>;
  return (
    <span className="text-sm">
      {electives.map((e, i) => {
        const low = e.average !== null && e.average < below;
        return (
          <span key={e.subjectId}>
            {i > 0 && "; "}
            <span className={low ? "font-semibold text-danger" : ""}>
              {e.subjectName} {e.average === null ? "–" : dec(e.average)}
              {low && " (dưới mốc)"}
            </span>
          </span>
        );
      })}
    </span>
  );
}
