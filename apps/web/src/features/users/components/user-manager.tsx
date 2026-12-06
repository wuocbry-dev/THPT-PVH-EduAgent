"use client";

import {
  ROLE_NAMES,
  ROLES,
  USER_STATUS_NAMES,
  USER_STATUSES,
  PASSWORD_MIN_LENGTH,
  TEACHING_CONFIRM_REQUIRED,
  type AccountSlipDto,
  type UserDto,
  type UserListDto,
} from "@pvh/shared";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { reissueActivationCode, SlipResult } from "@/features/roster";
import { ApiError } from "@/shared/lib/api-client";
import { usePortalBase } from "@/shared/lib/use-portal-base";

import {
  listClassOptions,
  listDepartmentOptions,
  listUsers,
  resetUserPassword,
  setUserStatus,
  USERS_PAGE_SIZE,
  type UserFilters,
} from "../api/users-api";
import { CompleteProfileDialog } from "./complete-profile-dialog";
import type { ProfileOptions } from "./profile-fields";
import { UserForm } from "./user-form";
import {
  Badge,
  Button,
  buttonStyles,
  Checkbox,
  EmptyState,
  errorClass,
  ErrorState,
  Input,
  Select,
  Skeleton,
  Table,
  useConfirm,
  usePrompt,
  useToast,
} from "@/shared/ui";
import { BulkVerifyButton, setNotifyLoginFor } from "@/features/notify-email";

type Editing = { mode: "create" } | { mode: "edit"; user: UserDto } | null;

const EMPTY_FILTERS: UserFilters = { q: "", status: "", role: "", classId: "", missingProfile: false, page: 1 };
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function UserManager() {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const toast = useToast();
  const base = usePortalBase();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [result, setResult] = useState<UserListDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [options, setOptions] = useState<ProfileOptions>({ departments: [], classes: [] });
  const classes = options.classes;
  const [completing, setCompleting] = useState<UserDto | null>(null);
  // Phiếu vừa cấp (tạo mới, bổ sung hồ sơ, cấp lại): mã kích hoạt chỉ có ở đây, đóng panel là mất.
  const [slip, setSlip] = useState<AccountSlipDto | null>(null);
  // Tăng sau mỗi thay đổi để tải lại danh sách.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    listUsers(filters)
      .then((data) => {
        if (!current) return;
        setResult(data);
        setLoadError(null);
      })
      .catch((err) => current && setLoadError(errorText(err)));
    return () => {
      current = false;
    };
  }, [filters, version]);

  useEffect(() => {
    // Lớp (lọc, chọn lớp chủ nhiệm/lớp học) và tổ (hồ sơ giáo viên). Người không có quyền học vụ thì danh sách trống (lỗi bỏ qua).
    void Promise.all([listClassOptions().catch(() => []), listDepartmentOptions().catch(() => [])]).then(([cls, departments]) =>
      setOptions({ classes: cls, departments }),
    );
  }, []);

  const reload = () => setVersion((v) => v + 1);

  function onSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFilters({
      q: String(form.get("q")).trim(),
      status: String(form.get("status")) as UserFilters["status"],
      role: String(form.get("role")) as UserFilters["role"],
      classId: String(form.get("classId")),
      missingProfile: form.get("missingProfile") === "on",
      page: 1,
    });
  }

  async function toggleLock(user: UserDto) {
    const lock = user.status !== "LOCKED";
    if (lock && !(await ask(`Khóa tài khoản ${user.fullName}? Người này sẽ bị đăng xuất ngay.`))) return;
    try {
      try {
        await setUserStatus(user.id, lock ? "LOCKED" : "ACTIVE");
      } catch (err) {
        // Bước 52: người còn chủ nhiệm/phân công đang hiệu lực – nói rõ hậu quả rồi mới khoá.
        if (!(err instanceof ApiError && err.code === TEACHING_CONFIRM_REQUIRED)) throw err;
        const ok = await ask({ title: `Khóa tài khoản ${user.fullName}?`, message: err.message, confirmLabel: "Vẫn khóa", tone: "danger" });
        if (!ok) return;
        await setUserStatus(user.id, "LOCKED", true);
      }
      reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function resetPassword(user: UserDto) {
    const newPassword = await promptFor({
      title: `Đặt mật khẩu hộ cho ${user.fullName}`,
      message:
        "Nên dùng “Cấp lại mã kích hoạt” thay thế: người dùng tự đặt mật khẩu, quản trị không biết mật khẩu. Nếu vẫn đặt hộ: mọi phiên đăng nhập của người này bị đăng xuất, họ phải đổi mật khẩu ngay lần đăng nhập tới (web và Telegram đều bị chặn đến khi đổi), và phiếu kích hoạt chưa dùng của họ hết hiệu lực.",
      label: "Mật khẩu mới",
      hint: `Ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`,
      kind: "password",
      required: true,
      minLength: PASSWORD_MIN_LENGTH,
      confirmLabel: "Đặt mật khẩu hộ",
    });
    if (!newPassword) return;
    try {
      await resetUserPassword(user.id, newPassword);
      toast.success("Đã đặt mật khẩu hộ. Phiên đăng nhập của người này đã bị đăng xuất; họ phải đổi mật khẩu khi đăng nhập lại.");
    } catch (err) {
      setError(errorText(err));
    }
  }

  // Bổ sung bước 43: bật/tắt hộ đăng nhập bằng email cá nhân đã xác minh (bàn giao tài khoản).
  async function togglePersonalLogin(user: UserDto) {
    const enable = !user.personalEmailLogin;
    const ok = await ask({
      title: enable ? `Cho ${user.fullName} đăng nhập bằng email cá nhân?` : `Tắt đăng nhập bằng email cá nhân của ${user.fullName}?`,
      message: enable
        ? `Người này đăng nhập được bằng email ${user.personalEmail} (đã tự xác minh), cùng mật khẩu hiện tại. Tài khoản được cấp vẫn dùng được. Cả hai hộp thư nhận thư báo.`
        : "Người này vẫn đăng nhập bằng tài khoản được cấp; email cá nhân vẫn nhận thông báo và thư quên mật khẩu.",
      confirmLabel: enable ? "Bật" : "Tắt",
    });
    if (!ok) return;
    try {
      await setNotifyLoginFor(user.id, enable);
      reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function reissue(user: UserDto) {
    const warn = `Cấp lại mã kích hoạt cho ${user.fullName}? Mã in trước đó sẽ mất hiệu lực và mọi phiên đăng nhập của người này bị đăng xuất.`;
    if (!(await ask(warn))) return;
    try {
      setSlip(await reissueActivationCode(user.id));
      reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const totalPages = result ? Math.max(1, Math.ceil(result.total / USERS_PAGE_SIZE)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <form onSubmit={onSearch} className="flex flex-wrap items-end gap-2">
          <Input name="q" placeholder="Tìm theo tên, email hoặc mã" className="w-60" />
          <Select name="status" defaultValue="" className="w-auto">
            <option value="">Mọi trạng thái</option>
            {USER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {USER_STATUS_NAMES[s]}
              </option>
            ))}
          </Select>
          <Select name="role" defaultValue="" className="w-auto">
            <option value="">Mọi vai trò</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAMES[r]}
              </option>
            ))}
          </Select>
          <Select name="classId" defaultValue="" className="w-auto" aria-label="Lọc theo lớp">
            <option value="">Mọi lớp</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                Lớp {c.name}
              </option>
            ))}
          </Select>
          <Checkbox name="missingProfile" label="Thiếu hồ sơ" />
          <Button type="submit" variant="secondary">
            Lọc
          </Button>
        </form>
        <div className="flex flex-wrap gap-2">
          <BulkVerifyButton />
          <Button onClick={() => setEditing({ mode: "create" })}>Thêm người dùng</Button>
        </div>
      </div>

      {editing && (
        <UserForm
          key={editing.mode === "edit" ? editing.user.id : "create"}
          user={editing.mode === "edit" ? editing.user : undefined}
          options={options}
          onCancel={() => setEditing(null)}
          onSaved={(created) => {
            toast.success(created ? `Đã tạo tài khoản cho ${created.fullName}. In phiếu kích hoạt bên dưới.` : "Đã lưu thay đổi");
            setEditing(null);
            if (created) setSlip(created);
            reload();
          }}
        />
      )}
      {completing && (
        <CompleteProfileDialog
          user={completing}
          options={options}
          onClose={() => setCompleting(null)}
          onDone={(issued) => {
            toast.success(`Đã bổ sung hồ sơ cho ${completing.fullName}`);
            setCompleting(null);
            if (issued) setSlip(issued);
            reload();
          }}
        />
      )}

      {error && <p className={errorClass}>{error}</p>}
      {loadError && <ErrorState message={loadError} onRetry={reload} />}

      {slip && <SlipResult slips={[slip]} onClose={() => setSlip(null)} intro={`Phiếu của ${slip.fullName}.`} />}

      {result === null && !error ? (
        <Skeleton />
      ) : (
        result && (
          <>
            <Table className="min-w-[56rem]" wrapperClassName="print:hidden" stickyFirstColumn label="Danh sách người dùng">
              <thead className="border-b border-border">
                <tr>
                  <th className="py-2 pr-4">Họ tên</th>
                  <th className="py-2 pr-4">Mã</th>
                  <th className="py-2 pr-4">Email</th>
                  <th className="py-2 pr-4">Lớp</th>
                  <th className="py-2 pr-4">Vai trò</th>
                  <th className="py-2 pr-4">Trạng thái</th>
                  <th className="py-2">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {result.items.map((user) => (
                  <tr key={user.id}>
                    <td className="py-2 pr-4">{user.fullName}</td>
                    <td className="py-2 pr-4 font-mono">{user.code ?? ""}</td>
                    <td className="py-2 pr-4">{user.email ?? "—"}</td>
                    <td className="py-2 pr-4">{user.className ?? ""}</td>
                    <td className="py-2 pr-4">
                      {user.roles.map((r) => ROLE_NAMES[r]).join(", ")}
                      {user.missingProfile && (
                        <div className="mt-1">
                          <Badge tone="warning">Thiếu hồ sơ</Badge>
                        </div>
                      )}
                    </td>
                    <td className={`py-2 pr-4 ${user.status === "LOCKED" ? "text-danger" : ""}`}>
                      {USER_STATUS_NAMES[user.status]}
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing({ mode: "edit", user })}>
                        Sửa
                      </Button>
                      {user.missingProfile && (
                        <Button size="sm" variant="secondary" onClick={() => setCompleting(user)}>
                          Bổ sung hồ sơ
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => toggleLock(user)}>
                        {user.status === "LOCKED" ? "Mở khóa" : "Khóa"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => resetPassword(user)} title="Khuyên dùng Cấp lại mã kích hoạt thay thế">
                        Đặt mật khẩu hộ
                      </Button>
                      {/* Bước 26: xem/thu hồi phiên, buộc đăng xuất ở trang Bảo mật và đăng nhập. */}
                      <Link className={buttonStyles({ variant: "ghost", size: "sm" })} href={`${base}/giam-sat?tab=phien&user=${user.id}`}>
                        Phiên đăng nhập
                      </Link>
                      {user.personalEmail && !user.roles.every((r) => r === "STUDENT") && (
                        <Button size="sm" variant="ghost" onClick={() => togglePersonalLogin(user)} title={`Email cá nhân đã xác minh: ${user.personalEmail}`}>
                          {user.personalEmailLogin ? "Tắt đăng nhập bằng email cá nhân" : "Cho đăng nhập bằng email cá nhân"}
                        </Button>
                      )}
                      {user.status !== "LOCKED" && (
                        <Button size="sm" variant="ghost" onClick={() => reissue(user)}>
                          Cấp lại mã kích hoạt
                        </Button>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
                {result.items.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-2">
                      <EmptyState title="Không có người dùng phù hợp." className="border-0">Thử bỏ bớt điều kiện lọc hoặc tìm theo mã/email khác.</EmptyState>
                    </td>
                  </tr>
                )}
              </tbody>
            </Table>
            <div className="flex items-center gap-4 text-sm print:hidden">
              <Button
                
                disabled={filters.page <= 1}
                onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}
                variant="ghost"
              >
                Trang trước
              </Button>
              <span>
                Trang {filters.page}/{totalPages} · {result.total} người dùng
              </span>
              <Button
                
                disabled={filters.page >= totalPages}
                onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}
                variant="ghost"
              >
                Trang sau
              </Button>
            </div>
          </>
        )
      )}
    </div>
  );
}
