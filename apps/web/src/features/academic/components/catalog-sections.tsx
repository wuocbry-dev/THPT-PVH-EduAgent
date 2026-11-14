"use client";

import { GRADING_TYPE_NAMES, GRADING_TYPES, type GradingType } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import {
  createDepartment,
  createRoom,
  createSubject,
  deleteDepartment,
  deleteRoom,
  deleteSubject,
  listDepartments,
  listRooms,
  listSubjects,
  updateDepartment,
  updateRoom,
  updateSubject,
} from "../api/academic-api";
import { errorText, useData } from "@/shared/lib/use-data";
import { Button, Checkbox, errorClass, ErrorState, Input, Select, Table, useConfirm, usePrompt } from "@/shared/ui";

// Chạy một thao tác, báo lỗi tiếng Việt từ API và tải lại danh sách khi xong.
function useRunner(reload: () => void) {
  const [error, setError] = useState<string | null>(null);
  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      reload();
    } catch (err) {
      setError(errorText(err));
    }
  }
  return { error, run };
}

export function DepartmentSection() {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const departments = useData(listDepartments, undefined);
  const { error, run } = useRunner(departments.reload);

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    void run(async () => {
      await createDepartment(String(new FormData(form).get("name")).trim());
      form.reset();
    });
  }

  return (
    <section className="space-y-4" aria-label="Tổ chuyên môn">
      {error && <p className={errorClass}>{error}</p>}
      {departments.error && <ErrorState message={departments.error} onRetry={departments.reload} />}
      <ul className="space-y-2 text-sm">
        {departments.data?.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3">
            <span className="min-w-56 font-medium">{d.name}</span>
            <Button
              
              variant="secondary" size="sm"
              onClick={async () => {
                const name = await promptFor({ title: "Đổi tên tổ", label: "Tên tổ mới", defaultValue: d.name, required: true, confirmLabel: "Lưu" });
                if (name && name !== d.name) void run(() => updateDepartment(d.id, name));
              }}
            >
              Đổi tên
            </Button>
            <Button variant="secondary" size="sm" onClick={async () => (await ask(`Xóa ${d.name}?`)) && run(() => deleteDepartment(d.id))}>
              Xóa
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={onAdd} className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span>Tên tổ chuyên môn</span>
          <Input name="name" required maxLength={100} className="w-64" />
        </label>
        <Button type="submit" >
          Thêm tổ
        </Button>
      </form>
    </section>
  );
}

export function SubjectSection() {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const subjects = useData(listSubjects, undefined);
  const departments = useData(listDepartments, undefined);
  // Bước 40: loại phòng bộ môn chọn trong các loại phòng đang có (không gõ tự do).
  const rooms = useData(listRooms, undefined);
  const roomKinds = [...new Set((rooms.data ?? []).map((r) => r.kind).filter((k): k is string => !!k))].sort((a, b) => a.localeCompare(b, "vi"));
  const { error, run } = useRunner(subjects.reload);

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      await createSubject({
        code: String(data.get("code")).trim(),
        name: String(data.get("name")).trim(),
        departmentId: String(data.get("departmentId")) || null,
        gradingType: String(data.get("gradingType")) as GradingType,
        isElective: data.get("isElective") === "on",
        roomKind: String(data.get("roomKind") ?? "") || null,
        prefersDouble: data.get("prefersDouble") === "on",
      });
      form.reset();
    });
  }

  return (
    <section className="space-y-4" aria-label="Môn học">
      {error && <p className={errorClass}>{error}</p>}
      {subjects.error && <ErrorState message={subjects.error} onRetry={subjects.reload} />}
      <Table>
        <thead className="border-b border-border">
          <tr>
            <th className="py-2 pr-4">Mã</th>
            <th className="py-2 pr-4">Tên môn</th>
            <th className="py-2 pr-4">Tổ chuyên môn</th>
            <th className="py-2 pr-4">Đánh giá</th>
            <th className="py-2 pr-4" title="Môn lựa chọn theo GDPT 2018: dùng khi rà soát tổ hợp lúc chuyển năm học">
              Môn lựa chọn
            </th>
            <th className="py-2 pr-4" title="Gợi ý xếp lịch: mọi tiết của môn cần phòng loại này">
              Phòng bộ môn
            </th>
            <th className="py-2 pr-4" title="Gợi ý xếp lịch ưu tiên xếp hai tiết liền nhau">
              Tiết đôi
            </th>
            <th className="py-2">Thao tác</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {subjects.data?.map((s) => (
            <tr key={s.id}>
              <td className="py-2 pr-4 font-mono">{s.code}</td>
              <td className="py-2 pr-4">{s.name}</td>
              <td className="py-2 pr-4">
                <Select
                  aria-label={`Tổ của môn ${s.name}`}
                  value={s.departmentId ?? ""}
                  onChange={(e) => run(() => updateSubject(s.id, { departmentId: e.target.value || null }))}
                  className="w-56"
                >
                  <option value="">— Chưa có —</option>
                  {departments.data?.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </td>
              <td className="py-2 pr-4">
                <Select
                  aria-label={`Cách đánh giá môn ${s.name}`}
                  value={s.gradingType}
                  onChange={(e) => run(() => updateSubject(s.id, { gradingType: e.target.value as GradingType }))}
                  className="w-36"
                >
                  {GRADING_TYPES.map((g) => (
                    <option key={g} value={g}>
                      {GRADING_TYPE_NAMES[g]}
                    </option>
                  ))}
                </Select>
              </td>
              <td className="py-2 pr-4">
                <Checkbox
                  aria-label={`Môn ${s.name} là môn lựa chọn`}
                  label={s.isElective ? "Có" : "Không"}
                  checked={s.isElective}
                  onChange={(e) => run(() => updateSubject(s.id, { isElective: e.target.checked }))}
                />
              </td>
              <td className="py-2 pr-4">
                <Select
                  aria-label={`Phòng bộ môn của môn ${s.name}`}
                  value={s.roomKind ?? ""}
                  onChange={(e) => run(() => updateSubject(s.id, { roomKind: e.target.value || null }))}
                  className="w-40"
                >
                  <option value="">Không cần</option>
                  {roomKinds.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </Select>
              </td>
              <td className="py-2 pr-4">
                <Checkbox
                  aria-label={`Môn ${s.name} ưu tiên tiết đôi`}
                  label={s.prefersDouble ? "Có" : "Không"}
                  checked={s.prefersDouble}
                  onChange={(e) => run(() => updateSubject(s.id, { prefersDouble: e.target.checked }))}
                />
              </td>
              <td className="py-2"><div className="flex flex-wrap gap-2">
                <Button
                  
                  variant="secondary" size="sm"
                  onClick={async () => {
                    const name = await promptFor({ title: "Đổi tên môn", label: "Tên môn mới", defaultValue: s.name, required: true, confirmLabel: "Lưu" });
                    if (name && name !== s.name) void run(() => updateSubject(s.id, { name }));
                  }}
                >
                  Đổi tên
                </Button>
                <Button variant="secondary" size="sm" onClick={async () => (await ask(`Xóa môn ${s.name}?`)) && run(() => deleteSubject(s.id))}>
                  Xóa
                </Button>
              </div></td>
            </tr>
          ))}
        </tbody>
      </Table>
      <form onSubmit={onAdd} className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span>Mã môn</span>
          <Input name="code" required maxLength={20} className="w-28" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Tên môn</span>
          <Input name="name" required maxLength={100} className="w-56" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Tổ chuyên môn</span>
          <Select name="departmentId" className="w-56">
            <option value="">— Chưa có —</option>
            {departments.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Đánh giá</span>
          <Select name="gradingType" className="w-36">
            {GRADING_TYPES.map((g) => (
              <option key={g} value={g}>
                {GRADING_TYPE_NAMES[g]}
              </option>
            ))}
          </Select>
        </label>
        <Checkbox name="isElective" label="Môn lựa chọn" description="Theo GDPT 2018 (Địa lí, Vật lí, Tin học…)" />
        <label className="space-y-1 text-sm">
          <span>Phòng bộ môn</span>
          <Select name="roomKind" className="w-40">
            <option value="">Không cần</option>
            {roomKinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </Select>
        </label>
        <Checkbox name="prefersDouble" label="Ưu tiên tiết đôi" description="Thể dục, thực hành…" />
        <Button type="submit" >
          Thêm môn
        </Button>
      </form>
    </section>
  );
}

export function RoomSection() {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const rooms = useData(listRooms, undefined);
  const { error, run } = useRunner(rooms.reload);

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      await createRoom({ name: String(data.get("name")).trim(), kind: String(data.get("kind")).trim() || null });
      form.reset();
    });
  }

  return (
    <section className="space-y-4" aria-label="Phòng bộ môn">
      <p className="text-sm text-muted">Chỉ phòng bộ môn (Tin học, thí nghiệm, nhà/sân thể chất…), không quản lý từng phòng học thường.</p>
      {error && <p className={errorClass}>{error}</p>}
      {rooms.error && <ErrorState message={rooms.error} onRetry={rooms.reload} />}
      <ul className="space-y-2 text-sm">
        {rooms.data?.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3">
            <span className="min-w-56 font-medium">{r.name}</span>
            <span className="min-w-28 text-muted">{r.kind ?? ""}</span>
            <Button
              
              variant="secondary" size="sm"
              onClick={async () => {
                const name = await promptFor({ title: "Đổi tên phòng", label: "Tên phòng mới", defaultValue: r.name, required: true, confirmLabel: "Lưu" });
                if (name && name !== r.name) void run(() => updateRoom(r.id, { name }));
              }}
            >
              Đổi tên
            </Button>
            <Button variant="secondary" size="sm" onClick={async () => (await ask(`Xóa ${r.name}?`)) && run(() => deleteRoom(r.id))}>
              Xóa
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={onAdd} className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span>Tên phòng</span>
          <Input name="name" required maxLength={100} className="w-64" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Loại (tuỳ chọn)</span>
          <Input name="kind" maxLength={50} placeholder="Tin học, Thí nghiệm…" className="w-48" />
        </label>
        <Button type="submit" >
          Thêm phòng
        </Button>
      </form>
    </section>
  );
}
