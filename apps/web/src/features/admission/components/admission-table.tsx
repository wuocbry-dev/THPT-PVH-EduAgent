import { getAdmission } from "../api/get-admission";
import { Alert, Table } from "@/shared/ui";

const score = (value: number | null) => (value === null ? "—" : value.toLocaleString("vi-VN", { minimumFractionDigits: 2 }));

// F05 – chỉ tiêu và điểm chuẩn lớp 10 qua các năm. Đọc dữ liệu có cache nên đặt trong <Suspense>.
export async function AdmissionTable() {
  const stats = await getAdmission();

  if (stats === null) {
    return <Alert tone="warning">Không tải được dữ liệu tuyển sinh lúc này. Hãy tải lại trang sau ít phút.</Alert>;
  }
  if (stats.length === 0) return <p className="text-sm text-muted">Thông tin tuyển sinh đang được cập nhật.</p>;

  return (
    <Table className="min-w-[32rem]" maxHeight="none" label="Chỉ tiêu và điểm chuẩn lớp 10">
      <caption className="sr-only">Chỉ tiêu và điểm chuẩn lớp 10 theo năm học</caption>
      <thead>
        <tr>
          <th scope="col">Năm học</th>
          <th scope="col" className="num">Chỉ tiêu</th>
          <th scope="col" className="num">Điểm chuẩn NV1</th>
          <th scope="col" className="num">NV2</th>
          <th scope="col" className="num">NV3</th>
          <th scope="col">Ghi chú</th>
        </tr>
      </thead>
      <tbody>
        {stats.map((s) => (
          <tr key={s.schoolYear}>
            <th scope="row" className="font-semibold">{s.schoolYear}</th>
            <td className="num">{s.quota.toLocaleString("vi-VN")}</td>
            <td className="num">{score(s.benchmarkNv1)}</td>
            <td className="num">{score(s.benchmarkNv2)}</td>
            <td className="num">{score(s.benchmarkNv3)}</td>
            <td className="text-muted">{s.note ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
