import { HOMEROOM_MISSING_FILTER, HOMEROOM_PROBLEM_CONSEQUENCE } from "@pvh/shared";
import { UserX } from "lucide-react";
import { ActionTile } from "@/shared/ui";
import { getOverview } from "../api/get-overview";

// Số liệu toàn trường cho Ban giám hiệu. Đọc phiên đăng nhập nên phải đặt trong <Suspense>.
// Bước 52: có lớp chưa có chủ nhiệm hoạt động thì thêm ô việc cần làm dẫn tới Học vụ (lọc sẵn các lớp đó); không có thì không hiện.
export async function SchoolOverview({ base = "/bgh" }: { base?: string }) {
  const o = await getOverview();
  const items = [
    { label: "Lớp", value: o.classes },
    { label: "Học sinh", value: o.students },
    { label: "Giáo viên", value: o.teachers },
  ];

  return (
    <section aria-label="Toàn trường" className="space-y-2">
      <h2 className="text-lg font-semibold">Toàn trường{o.schoolYearName ? ` · năm học ${o.schoolYearName}` : ""}</h2>
      {o.classesWithoutHomeroom > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ActionTile
            href={`${base}/hoc-vu?chu-nhiem=${HOMEROOM_MISSING_FILTER}`}
            label="Lớp chưa có chủ nhiệm hoạt động"
            value={o.classesWithoutHomeroom.toLocaleString("vi-VN")}
            hint={`${HOMEROOM_PROBLEM_CONSEQUENCE[0]!.toUpperCase()}${HOMEROOM_PROBLEM_CONSEQUENCE.slice(1)}.`}
            icon={UserX}
            tone="attention"
          />
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-3">
        {items.map((i) => (
          <li key={i.label} className="rounded-2xl bg-surface border border-border p-4">
            <p className="text-sm text-muted">{i.label}</p>
            <p className="text-3xl font-bold">{i.value.toLocaleString("vi-VN")}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
