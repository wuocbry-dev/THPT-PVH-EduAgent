"use client";

import type { AccountSlipDto, ClassStudentDto, ClassStudentFilter } from "@pvh/shared";
import Link from "next/link";
import { useState } from "react";
import { reissueActivationCode, SlipSheet } from "@/features/roster";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { getMyAcademicClient, listClassStudents } from "../api/academic-api";
import { Button, buttonStyles, EmptyState, errorClass, Select, Skeleton, Table, Tabs, useConfirm, ErrorState } from "@/shared/ui";
import { EnrollmentBadge, FILTER_TABS } from "./class-students";
import { StudentHistoryDialog } from "./student-history";

const smallButton = buttonStyles({ variant: "secondary", size: "sm" });
const STATUS: Record<ClassStudentDto["status"], string> = { ACTIVE: "Đã kích hoạt", PENDING: "Chờ kích hoạt", LOCKED: "Đang bị khoá" };
// Khoá "lớp:bộ lọc"; mặc định chỉ học sinh đang học (bước 33).
const loadStudents = (key: string) => {
  const [classId = "", filter = "studying"] = key.split(":");
  return classId ? listClassStudents(classId, filter as ClassStudentFilter) : Promise.resolve(null);
};

// Cổng giáo viên – lớp chủ nhiệm: danh sách học sinh (trạng thái tài khoản, lần đăng nhập gần nhất), cấp lại mã kích hoạt
// và in phiếu cho các em quên mật khẩu/mất phiếu. Mã chỉ hiện một lần ngay sau khi cấp.
export function HomeroomClass() {
  const ask = useConfirm();
  const me = useData(getMyAcademicClient, undefined);
  const [selected, setSelected] = useState<string | null>(null);
  const classId = selected ?? me.data?.homeroomClasses[0]?.id ?? "";
  const [filter, setFilter] = useState<ClassStudentFilter>("studying");
  const students = useData(loadStudents, `${classId}:${filter}`);
  const [history, setHistory] = useState<ClassStudentDto | null>(null);
  const [slips, setSlips] = useState<AccountSlipDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function reissue(s: ClassStudentDto) {
    if (!(await ask(`Cấp lại mã kích hoạt cho ${s.fullName} (${s.studentCode})? Mã cũ và mọi phiên đăng nhập của em sẽ bị huỷ.`))) return;
    setBusy(s.userId);
    setError(null);
    try {
      const slip = await reissueActivationCode(s.userId);
      setSlips((prev) => [...prev.filter((p) => p.userId !== slip.userId), slip]);
      students.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  if (me.error) return <ErrorState message={me.error} onRetry={me.reload} />;
  if (!me.data) return <Skeleton />;
  const classes = me.data.homeroomClasses;
  if (classes.length === 0)
    return (
      <EmptyState title="Bạn không chủ nhiệm lớp nào trong năm học hiện hành">
        Trang này dành cho giáo viên chủ nhiệm. Nếu bạn vừa được phân công chủ nhiệm, hãy liên hệ quản trị để cập nhật lớp.
      </EmptyState>
    );
  const list = students.data ?? [];
  const studying = list.filter((s) => s.enrollmentStatus === "STUDYING");
  const pending = studying.filter((s) => s.status === "PENDING").length;
  const never = studying.filter((s) => s.status === "ACTIVE" && !s.lastLoginAt).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        {classes.length > 1 && (
          <label className="space-y-1 text-sm">
            <span>Lớp</span>
            <Select value={classId} onChange={(e) => (setSelected(e.target.value), setSlips([]), setFilter("studying"))} className="w-auto">
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        <Link href="/giao-vien/thong-bao" className={smallButton}>
          Gửi thông báo cho lớp
        </Link>
      </div>

      {students.error && <ErrorState message={students.error} onRetry={students.reload} />}
      {error && <p className={errorClass}>{error}</p>}
      {students.data && (
        <section className="space-y-2 print:hidden" aria-label="Danh sách lớp">
          <Tabs label="Lọc học sinh theo trạng thái" items={FILTER_TABS} value={filter} onChange={setFilter} />
          {filter !== "left" && (
            <p className="text-sm">
              Sĩ số <strong>{studying.length}</strong> · chờ kích hoạt <strong>{pending}</strong> · đã kích hoạt nhưng chưa đăng nhập lần nào{" "}
              <strong>{never}</strong>
            </p>
          )}
          {list.length === 0 && (
            <p className="text-sm text-muted">{filter === "left" ? "Lớp không có học sinh đã nghỉ học hoặc chuyển trường." : "Lớp chưa có học sinh."}</p>
          )}
          <Table stickyFirstColumn>
            <thead className="border-b border-border">
              <tr>
                <th className="px-2 py-2">STT</th>
                <th className="px-2 py-2">Mã HS</th>
                <th className="px-2 py-2">Họ và tên</th>
                <th className="px-2 py-2">Trạng thái</th>
                <th className="px-2 py-2">Tài khoản</th>
                <th className="whitespace-nowrap px-2 py-2">Đăng nhập gần nhất</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.map((s, i) => (
                <tr key={s.userId} className={`border-b border-border ${s.enrollmentStatus === "STUDYING" ? "" : "text-muted"}`}>
                  <td className="px-2 py-1.5">{i + 1}</td>
                  <td className="px-2 py-1.5 font-mono">{s.studentCode}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{s.fullName}</td>
                  <td className="px-2 py-1.5">
                    <EnrollmentBadge student={s} />
                  </td>
                  <td className={`whitespace-nowrap px-2 py-1.5 ${s.status === "ACTIVE" ? "" : "text-warning"}`}>{STATUS[s.status]}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{s.lastLoginAt ? formatDateTime(s.lastLoginAt) : <span className="text-muted">chưa có</span>}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="whitespace-nowrap"
                        disabled={busy === s.userId || s.status === "LOCKED" || s.enrollmentStatus !== "STUDYING"}
                        onClick={() => void reissue(s)}
                      >
                        Cấp lại mã
                      </Button>
                      <Button variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => setHistory(s)}>
                        Lịch sử{s.transfers > 0 ? ` (${s.transfers})` : ""}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}

      {history && <StudentHistoryDialog userId={history.userId} fullName={history.fullName} onClose={() => setHistory(null)} />}

      {slips.length > 0 && (
        <section className="space-y-2" aria-label="Phiếu tài khoản vừa cấp">
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <p className="text-sm">Mã kích hoạt chỉ hiện một lần: hãy in phiếu và phát cho học sinh ngay.</p>
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              In phiếu
            </Button>
          </div>
          <SlipSheet slips={slips} />
        </section>
      )}
    </div>
  );
}
