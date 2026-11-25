"use client";

import { AssistantPageMark } from "@/shared/lib/assistant-page";
import {
  ENROLLMENT_STATUS_NAMES,
  GENDER_NAMES,
  LEAVE_STATUSES,
  USER_STATUS_NAMES,
  type AccountSlipDto,
  type ClassStudentDto,
  type ClassStudentFilter,
  type LeaveStatus,
} from "@pvh/shared";
import { useState, type FormEvent } from "react";

import { AddStudentsDialog, ClassSlipsButton, SlipResult } from "@/features/roster";
import { ApiError } from "@/shared/lib/api-client";
import { formatIsoDay, vnToday } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  Badge,
  Button,
  Checkbox,
  DataState,
  DateInput,
  Dialog,
  errorClass,
  Field,
  Select,
  Table,
  Tabs,
  Textarea,
  useConfirm,
  useToast,
} from "@/shared/ui";
import { leaveStudent, listClassStudents, returnStudent, transferStudent } from "../api/academic-api";
import { StudentHistoryDialog } from "./student-history";

type ClassOption = {
  id: string;
  name: string;
  schoolYearId: string;
  gradeLevel: number;
};
// Khoá "lớp:bộ lọc" (chuỗi) để useData không tải lại vô hạn vì đối tượng mới mỗi lần vẽ.
const loadStudents = (key: string) => {
  const [classId = "", filter = "studying"] = key.split(":");
  return listClassStudents(classId, filter as ClassStudentFilter);
};

export const FILTER_TABS: { id: ClassStudentFilter; label: string }[] = [
  { id: "studying", label: "Đang học" },
  { id: "left", label: "Đã nghỉ" },
  { id: "all", label: "Tất cả" },
];

// Trạng thái của học sinh trong lớp (bước 33): đang học thì không hiện nhãn; đã nghỉ/chuyển trường kèm ngày.
export function EnrollmentBadge({ student }: { student: Pick<ClassStudentDto, "enrollmentStatus" | "leftAt"> }) {
  if (student.enrollmentStatus === "STUDYING") return <Badge tone="success">Đang học</Badge>;
  return (
    <Badge tone="warning">
      {ENROLLMENT_STATUS_NAMES[student.enrollmentStatus]}
      {student.leftAt ? ` từ ${formatIsoDay(student.leftAt)}` : ""}
    </Badge>
  );
}

// Học sinh của một lớp trong trang Học vụ: lọc theo trạng thái, cho nghỉ học/chuyển trường, học lại, chuyển lớp, lịch sử.
// Bước 48: thêm học sinh (từng em hoặc Excel của lớp) và in phiếu kích hoạt cả lớp – chỉ lớp của năm học hiện hành (`editable`).
export function ClassStudents({
  classId,
  classes,
  onChanged,
  editable,
}: {
  classId: string;
  classes: ClassOption[];
  onChanged: () => void;
  editable: boolean;
}) {
  const ask = useConfirm();
  const toast = useToast();
  const [filter, setFilter] = useState<ClassStudentFilter>("studying");
  const students = useData(loadStudents, `${classId}:${filter}`);
  const [moving, setMoving] = useState<ClassStudentDto | null>(null);
  const [leaving, setLeaving] = useState<ClassStudentDto | null>(null);
  const [history, setHistory] = useState<ClassStudentDto | null>(null);
  const [adding, setAdding] = useState(false);
  const [slips, setSlips] = useState<AccountSlipDto[]>([]);
  const current = classes.find((c) => c.id === classId);

  function done(message: string) {
    toast.success(message);
    students.reload();
    onChanged();
  }

  async function bringBack(s: ClassStudentDto) {
    const ok = await ask({
      title: `Cho ${s.fullName} học lại?`,
      message:
        "Em trở lại danh sách đang học: có trong bảng nhập điểm, tiến độ, sĩ số và thông báo của lớp. Tài khoản đã khoá (nếu có) vẫn khoá, mở ở trang Người dùng.",
      confirmLabel: "Cho học lại",
    });
    if (!ok) return;
    try {
      await returnStudent(s.userId);
      done(`${s.fullName} đã trở lại lớp`);
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  const list = students.data ?? [];
  const pendingCount = list.filter((s) => s.enrollmentStatus === "STUDYING" && s.status === "PENDING").length;
  return (
    <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
      <AssistantPageMark page={classId ? { kind: "class", id: classId, title: current?.name } : null} />
      {editable && current && (
        <div className="flex flex-wrap items-start gap-2">
          <Button size="sm" onClick={() => setAdding(true)}>
            Thêm học sinh
          </Button>
          {filter !== "left" && students.data && (
            <ClassSlipsButton
              classId={classId}
              className={current.name}
              pendingCount={pendingCount}
              onIssued={(issued) => (setSlips(issued), students.reload())}
            />
          )}
        </div>
      )}
      {slips.length > 0 && <SlipResult slips={slips} onClose={() => setSlips([])} />}
      <Tabs label="Lọc học sinh theo trạng thái" items={FILTER_TABS} value={filter} onChange={setFilter} />
      <DataState
        loading={!students.data}
        error={students.error}
        onRetry={students.reload}
        empty={list.length === 0}
        emptyTitle={filter === "left" ? "Không có học sinh đã nghỉ" : "Lớp chưa có học sinh"}
        emptyText={
          filter === "left"
            ? "Học sinh nghỉ học hoặc chuyển trường sẽ hiện ở đây, kèm ngày nghỉ."
            : editable
              ? "Lớp chưa có học sinh. Bấm Thêm học sinh để thêm từng em hoặc tải danh sách Excel của lớp."
              : "Lớp không có học sinh trong năm học này."
        }
        skeleton="table"
      >
        <Table dense>
          <thead className="border-b border-border">
            <tr>
              <th className="px-2 py-2">Mã HS</th>
              <th className="px-2 py-2">Họ và tên</th>
              <th className="px-2 py-2">Trạng thái</th>
              <th className="px-2 py-2">Tài khoản</th>
              <th className="px-2 py-2">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {list.map((s) => (
              <tr key={s.userId} className={s.enrollmentStatus === "STUDYING" ? "" : "text-muted"}>
                <td className="px-2 py-1.5 font-mono">{s.studentCode}</td>
                <td className="px-2 py-1.5 whitespace-nowrap">
                  {s.fullName}
                  {s.gender && <span className="text-muted"> · {GENDER_NAMES[s.gender]}</span>}
                </td>
                <td className="px-2 py-1.5">
                  <EnrollmentBadge student={s} />
                </td>
                <td className="px-2 py-1.5 whitespace-nowrap">{USER_STATUS_NAMES[s.status]}</td>
                <td className="px-2 py-1.5">
                  <div className="flex flex-wrap gap-1.5">
                    {s.enrollmentStatus === "STUDYING" ? (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => setMoving(s)}>
                          Chuyển lớp
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => setLeaving(s)}>
                          Cho nghỉ học
                        </Button>
                      </>
                    ) : (
                      <Button variant="secondary" size="sm" onClick={() => void bringBack(s)}>
                        Học lại
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setHistory(s)}>
                      Lịch sử{s.transfers > 0 ? ` (${s.transfers})` : ""}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </DataState>

      {moving && current && (
        <TransferDialog
          student={moving}
          from={current}
          targets={classes.filter((c) => c.id !== classId && c.schoolYearId === current.schoolYearId)}
          onClose={() => setMoving(null)}
          onDone={(name) => (setMoving(null), done(`Đã chuyển ${moving.fullName} sang lớp ${name}`))}
        />
      )}
      {leaving && (
        <LeaveDialog
          student={leaving}
          className={current?.name ?? ""}
          onClose={() => setLeaving(null)}
          onDone={() => (setLeaving(null), done(`Đã cập nhật trạng thái của ${leaving.fullName}`))}
        />
      )}
      {history && <StudentHistoryDialog userId={history.userId} fullName={history.fullName} onClose={() => setHistory(null)} />}
      {adding && current && (
        <AddStudentsDialog
          classId={classId}
          className={current.name}
          onClose={() => setAdding(false)}
          onAdded={(created, skipped) => {
            setAdding(false);
            setSlips(created);
            done(
              created.length > 0
                ? `Đã thêm ${created.length} học sinh vào lớp ${current.name}${skipped > 0 ? ` (bỏ qua ${skipped} dòng)` : ""}`
                : `Không có học sinh mới nào (bỏ qua ${skipped} dòng)`,
            );
          }}
        />
      )}
    </div>
  );
}

function TransferDialog({
  student,
  from,
  targets,
  onClose,
  onDone,
}: {
  student: ClassStudentDto;
  from: ClassOption;
  targets: ClassOption[];
  onClose: () => void;
  onDone: (className: string) => void;
}) {
  const ask = useConfirm();
  const [target, setTarget] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = targets.find((t) => t.id === target);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!chosen) return;
    const data = new FormData(e.currentTarget);
    const body = {
      classId: chosen.id,
      effectiveDate: String(data.get("effectiveDate") || "") || undefined,
      reason: String(data.get("reason") ?? "").trim() || null,
    };
    setPending(true);
    setError(null);
    try {
      await transferStudent(student.userId, body);
      onDone(chosen.name);
    } catch (err) {
      // Khác khối: API báo 409 kèm hậu quả, hỏi lại rồi gửi xác nhận.
      if (err instanceof ApiError && err.status === 409 && chosen.gradeLevel !== from.gradeLevel) {
        const ok = await ask({
          title: "Chuyển sang lớp khác khối?",
          message: err.message,
          confirmLabel: "Vẫn chuyển",
          tone: "danger",
        });
        if (ok) {
          try {
            await transferStudent(student.userId, {
              ...body,
              confirmCrossGrade: true,
            });
            onDone(chosen.name);
            return;
          } catch (again) {
            setError(errorText(again));
          }
        }
      } else {
        setError(errorText(err));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Chuyển lớp: ${student.fullName}`}
      description={`Hiện học lớp ${from.name}. Điểm đã nhập vẫn giữ ở lớp ${from.name}: sổ điểm lớp mới hiện các cột đó kèm nhãn "từ lớp ${from.name}", giáo viên lớp cũ vẫn sửa được trong hạn. Đợt thi chung của khối mà em chưa có điểm sẽ nhập ở lớp mới.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Huỷ
          </Button>
          <Button type="submit" form="transfer-form" disabled={!chosen || pending}>
            {pending ? "Đang chuyển…" : "Chuyển lớp"}
          </Button>
        </>
      }
    >
      <form id="transfer-form" onSubmit={submit} className="space-y-3">
        {error && <p className={errorClass}>{error}</p>}
        <Field label="Sang lớp" required>
          {(p) => (
            <Select {...p} value={target} onChange={(e) => setTarget(e.target.value)} data-autofocus>
              <option value="">Chọn lớp…</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.gradeLevel !== from.gradeLevel ? ` (khối ${t.gradeLevel})` : ""}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {chosen && chosen.gradeLevel !== from.gradeLevel && (
          <p className="text-warning">Lớp {chosen.name} thuộc khối khác; hệ thống sẽ hỏi xác nhận trước khi chuyển.</p>
        )}
        <Field label="Ngày chuyển" hint="Bỏ trống là hôm nay.">
          {(p) => <DateInput {...p} name="effectiveDate" defaultValue={vnToday()} />}
        </Field>
        <Field label="Lý do (tuỳ chọn)">{(p) => <Textarea {...p} name="reason" maxLength={500} rows={2} />}</Field>
      </form>
    </Dialog>
  );
}

function LeaveDialog({
  student,
  className,
  onClose,
  onDone,
}: {
  student: ClassStudentDto;
  className: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      await leaveStudent(student.userId, {
        status: String(data.get("status")) as LeaveStatus,
        leftAt: String(data.get("leftAt")),
        note: String(data.get("note") ?? "").trim(),
        lockAccount: data.get("lockAccount") === "on",
      });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Cho nghỉ học: ${student.fullName}`}
      description={`Em không còn trong bảng nhập điểm, tiến độ, sĩ số, thông báo và trắc nghiệm của lớp ${className}. Điểm đã có KHÔNG bị xoá: sổ điểm vẫn hiện em (mờ, nhãn "đã nghỉ"). Có thể cho học lại sau.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Huỷ
          </Button>
          <Button type="submit" form="leave-form" variant="danger" disabled={pending}>
            {pending ? "Đang lưu…" : "Xác nhận"}
          </Button>
        </>
      }
    >
      <form id="leave-form" onSubmit={submit} className="space-y-3">
        {error && <p className={errorClass}>{error}</p>}
        <Field label="Hình thức" required>
          {(p) => (
            <Select {...p} name="status" defaultValue="DROPPED" data-autofocus>
              {LEAVE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ENROLLMENT_STATUS_NAMES[s]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Ngày nghỉ" required>
          {(p) => <DateInput {...p} name="leftAt" defaultValue={vnToday()} />}
        </Field>
        <Field label="Lý do" required>
          {(p) => <Textarea {...p} name="note" maxLength={500} rows={2} placeholder="Gia đình chuyển nơi ở, quyết định của nhà trường…" />}
        </Field>
        <Checkbox
          name="lockAccount"
          label="Khoá tài khoản ngay"
          description="Không khoá thì em vẫn đăng nhập được, nhưng cổng học sinh chỉ còn trang Hồ sơ và Điểm (chỉ xem)."
        />
      </form>
    </Dialog>
  );
}
