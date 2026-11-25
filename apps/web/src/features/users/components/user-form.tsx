"use client";

import { ROLE_NAMES, ROLES, type AccountSlipDto, type Role, type UserDto } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { createUser, updateUser } from "../api/users-api";
import { TeacherFields, teacherFromForm, type ProfileOptions } from "./profile-fields";
import { Button, Input, errorClass } from "@/shared/ui";

interface Props {
  // Có `user` thì là sửa, không thì là tạo mới.
  user?: UserDto;
  options: ProfileOptions;
  // Tạo mới trả phiếu kích hoạt để in.
  onSaved: (slip: AccountSlipDto | null) => void;
  onCancel: () => void;
}

// Học sinh không thêm ở đây (Học vụ → lớp); vai trò Học sinh không tích/bỏ bằng tay (bước 48).
const STAFF_ROLES = ROLES.filter((r) => r !== "STUDENT");

export function UserForm({ user, options, onSaved, onCancel }: Props) {
  const isStudent = !!user?.roles.includes("STUDENT");
  const [roles, setRoles] = useState<Role[]>(user?.roles ?? ["TEACHER"]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Hồ sơ giáo viên cần nhập khi tích Giáo viên cho người chưa có hồ sơ (tạo mới, hoặc vừa thêm vai trò cho tài khoản chưa có
  // mã giáo viên). Đã có vai trò mà thiếu hồ sơ thì dùng "Bổ sung hồ sơ".
  const needsTeacher = roles.includes("TEACHER") && (!user || (!user.roles.includes("TEACHER") && !user.code));

  function toggleRole(role: Role) {
    setRoles((cur) => (cur.includes(role) ? cur.filter((r) => r !== role) : [...cur, role]));
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fullName = String(form.get("fullName"));
    const phone = String(form.get("phone")) || null;
    const teacher = needsTeacher ? teacherFromForm(form) : undefined;
    setPending(true);
    setError(null);
    try {
      if (user) {
        await updateUser(user.id, isStudent ? { fullName, phone } : { fullName, phone, roles, teacher });
        onSaved(null);
      } else {
        const created = await createUser({ email: String(form.get("email")), fullName, phone, roles, teacher });
        onSaved(created.slip);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="max-w-md space-y-4 rounded-xl border border-border p-4">
      <h2 className="text-lg font-semibold">{user ? `Sửa: ${user.email ?? user.fullName}` : "Thêm người dùng"}</h2>
      {!user && (
        <>
          <p className="text-sm text-muted">
            Tài khoản mới ở trạng thái chờ kích hoạt; tạo xong sẽ có phiếu mã kích hoạt để người dùng tự đặt mật khẩu. Học sinh được thêm ở
            Học vụ → lớp.
          </p>
          <label className="block space-y-1 text-sm">
            <span>Email (dùng để đăng nhập)</span>
            <Input name="email" type="email" required />
          </label>
        </>
      )}
      <label className="block space-y-1 text-sm">
        <span>Họ tên</span>
        <Input name="fullName" defaultValue={user?.fullName} required />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Số điện thoại</span>
        <Input name="phone" defaultValue={user?.phone ?? ""} />
      </label>
      {isStudent ? (
        <p className="text-sm">
          Học sinh{user?.className ? ` – lớp ${user.className}` : ""}. Lớp, chuyển lớp, nghỉ học đổi ở Học vụ → lớp.
        </p>
      ) : (
        <fieldset className="space-y-1 text-sm">
          <legend>Vai trò</legend>
          {STAFF_ROLES.map((role) => (
            <label key={role} className="flex items-center gap-2">
              <input type="checkbox" checked={roles.includes(role)} onChange={() => toggleRole(role)} />
              {ROLE_NAMES[role]}
            </label>
          ))}
        </fieldset>
      )}
      {!isStudent && needsTeacher && <TeacherFields options={options} />}
      {error && <p className={errorClass}>{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending || (!isStudent && roles.length === 0)} full>
          {pending ? "Đang lưu…" : user ? "Lưu thay đổi" : "Tạo người dùng"}
        </Button>
        <Button onClick={onCancel} variant="secondary">
          Hủy
        </Button>
      </div>
    </form>
  );
}
