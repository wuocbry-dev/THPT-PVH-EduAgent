"use client";

import type { AccountSlipDto } from "@pvh/shared";
import { formatDate } from "@/shared/lib/format";

// Nhóm của phiếu: lớp (học sinh, giáo viên chủ nhiệm), "Giáo viên", hoặc "Nhân sự" (đăng nhập bằng email, bước 48).
const groupOf = (slip: AccountSlipDto) => slip.className ?? (slip.loginId.includes("@") ? "Nhân sự" : "Giáo viên");

// Phiếu tài khoản để in: mỗi lớp một trang, mỗi người một phiếu. Mã kích hoạt chỉ có trong dữ liệu vừa phát hành
// (hệ thống chỉ lưu bản băm), nên phiếu không dựng lại được sau khi rời trang.
export function SlipSheet({ slips }: { slips: AccountSlipDto[] }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const groups = new Map<string, AccountSlipDto[]>();
  for (const slip of slips) {
    const key = groupOf(slip);
    groups.set(key, [...(groups.get(key) ?? []), slip]);
  }

  return (
    <div className="space-y-6">
      {[...groups].map(([group, items]) => (
        <section key={group} className="break-after-page space-y-3 print:space-y-2">
          <h3 className="font-semibold print:text-lg">
            {group} · {items.length} phiếu
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 print:grid-cols-2 print:gap-2">
            {items.map((s) => (
              <article
                key={s.userId}
                className="break-inside-avoid space-y-1 rounded-xl border border-dashed border-border-strong p-3 text-sm"
              >
                <p className="text-xs uppercase text-muted">Trường THPT Phan Văn Hớn · Phiếu tài khoản</p>
                <p className="font-semibold">{s.fullName}</p>
                <p>
                  Lớp/nhóm: <span className="font-medium">{group}</span>
                </p>
                <p>
                  Đăng nhập bằng: <span className="font-mono font-semibold break-all">{s.loginId}</span>
                </p>
                <p>
                  Mã kích hoạt: <span className="font-mono text-base font-bold tracking-wider">{s.activationCode}</span>
                </p>
                <p className="text-xs text-muted">
                  Dùng một lần, hết hạn {formatDate(s.expiresAt)}. Vào <span className="font-mono">{origin}/kich-hoat</span>, nhập thông tin đăng
                  nhập ở trên, mã kích hoạt và đặt mật khẩu mới.
                </p>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
