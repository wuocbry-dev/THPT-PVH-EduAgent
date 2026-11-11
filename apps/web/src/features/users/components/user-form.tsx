"use client";

import { PASSWORD_MIN_LENGTH, ROLE_NAMES, ROLES, type Role, type UserDto } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { createUser, updateUser } from "../api/users-api";
import { Button, Input, errorClass } from "@/shared/ui";


interface Props {
  // Có `user` thì là sửa, không thì là tạo mới.
  user?: UserDto;
  onSaved: () => void;
  onCancel: () => void;
}

export function UserForm({ user, onSaved, onCancel }: Props) {
  const [roles, setRoles] = useState<Role[]>(user?.roles ?? ["TEACHER"]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function toggleRole(role: Role) {
    setRoles((cur) => (cur.includes(role) ? cur.filter((r) => r !== role) : [...cur, role]));
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fullName = String(form.get("fullName"));
    const phone = String(form.get("phone")) || null;
    setPending(true);
    setError(null);
    try {
      if (user) {
        await updateUser(user.id, { fullName, phone, roles });
      } else {
        await createUser({
          email: String(form.get("email")),
          password: String(form.get("password")),
          fullName,
          phone,
          roles,
        });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="max-w-md space-y-4 rounded-xl border border-border p-4"
    >
      <h2 className="text-lg font-semibold">{user ? `Sửa: ${user.email ?? user.fullName}` : "Thêm người dùng"}</h2>
      {!user && (
        <>
          <label className="block space-y-1 text-sm">
            <span>Email</span>
            <Input name="email" type="email" required />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Mật khẩu ban đầu (ít nhất {PASSWORD_MIN_LENGTH} ký tự)</span>
            <Input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              required
              
 />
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
      <fieldset className="space-y-1 text-sm">
        <legend>Vai trò</legend>
        {ROLES.map((role) => (
          <label key={role} className="flex items-center gap-2">
            <input type="checkbox" checked={roles.includes(role)} onChange={() => toggleRole(role)} />
            {ROLE_NAMES[role]}
          </label>
        ))}
      </fieldset>
      {error && <p className={errorClass}>{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending || roles.length === 0} full>
          {user ? "Lưu thay đổi" : "Tạo người dùng"}
        </Button>
        <Button onClick={onCancel} variant="secondary">
          Hủy
        </Button>
      </div>
    </form>
  );
}
