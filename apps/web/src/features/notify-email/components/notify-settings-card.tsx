"use client";

import { STUDENT_RESET_WAIT_HOURS, type EmailCategory, type NotificationPreferencesDto, type NotifyEmailDto } from "@pvh/shared";
import { useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { Alert, Badge, type BadgeTone, Button, Card, Checkbox, ErrorState, Field, Input, Skeleton, TimeInput, usePrompt, useToast } from "@/shared/ui";
import {
  getNotificationPreferences,
  getNotifyEmail,
  removeNotifyEmail,
  resendNotifyEmail,
  saveNotificationPreferences,
  setNotifyEmail,
  setNotifyLogin,
  verifyLoginEmail,
} from "../api/notify-email-api";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const STATE: Record<NotifyEmailDto["state"], { label: string; tone: BadgeTone }> = {
  none: { label: "Chưa có email", tone: "neutral" },
  pending: { label: "Chờ xác minh", tone: "warning" },
  verified: { label: "Đang nhận", tone: "success" },
  paused: { label: "Tạm ngừng", tone: "danger" },
};

// Bước 43 – "Nhận thông báo": email nhận thông báo (chỉ gửi khi đã xác minh), loại tin muốn nhận qua email, giờ yên lặng.
// Dùng chung ở trang Tài khoản (nhân sự) và Hồ sơ (học sinh). `student`: câu chữ xưng "em", không có đăng nhập bằng email cá nhân.
export function NotifySettingsCard({ student = false }: { student?: boolean }) {
  const address = useData(getNotifyEmail, null);
  const prefs = useData(getNotificationPreferences, null);
  return (
    <Card className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-navy">Nhận thông báo qua email</h2>
        {address.data && <Badge tone={STATE[address.data.state].tone}>{STATE[address.data.state].label}</Badge>}
      </div>
      {address.error && <ErrorState message={address.error} onRetry={address.reload} />}
      {!address.data && !address.error && <Skeleton lines={3} />}
      {address.data && <AddressBlock key={`${address.data.notifyEmail}-${address.data.state}`} status={address.data} student={student} onChanged={address.reload} />}
      {prefs.error && <ErrorState message={prefs.error} onRetry={prefs.reload} />}
      {prefs.data && address.data && (
        <PreferencesBlock
          key={JSON.stringify(prefs.data)}
          prefs={prefs.data}
          telegramLinked={address.data.telegramLinked}
          student={student}
          onSaved={prefs.reload}
        />
      )}
    </Card>
  );
}

function AddressBlock({ status, student, onChanged }: { status: NotifyEmailDto; student: boolean; onChanged: () => void }) {
  const toast = useToast();
  const promptFor = usePrompt();
  const [editing, setEditing] = useState(!status.notifyEmail && !status.current);
  const [email, setEmail] = useState(status.notifyEmail ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const you = student ? "em" : "bạn";

  async function run(action: () => Promise<unknown>, done: string) {
    setPending(true);
    setError(null);
    try {
      await action();
      toast.success(done);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  // Email nhận thông báo cũng nhận link quên mật khẩu, nên thêm/đổi/xoá phải nhập lại mật khẩu hiện tại.
  async function save() {
    const address = email.trim();
    const password = await promptFor({
      title: status.notifyEmail ? "Đổi email nhận thông báo?" : "Thêm email nhận thông báo?",
      message: (
        <>
          Trường sẽ gửi link xác minh tới <strong>{address}</strong>.
          {status.notifyEmailVerified && status.notifyEmail ? ` Địa chỉ cũ ${status.notifyEmail} sẽ nhận một thư báo việc đổi này.` : ""}
        </>
      ),
      label: "Mật khẩu hiện tại",
      kind: "password",
      required: true,
      confirmLabel: "Gửi link xác minh",
    });
    if (password === null) return;
    await run(() => setNotifyEmail(address, password), "Đã gửi link xác minh, hãy mở hộp thư để xác nhận");
  }

  async function remove() {
    const password = await promptFor({
      title: "Xoá email nhận thông báo?",
      message: student
        ? "Em sẽ không nhận email của trường nữa và không dùng email này để lấy lại mật khẩu được (vẫn xem thông báo trên cổng)."
        : status.canUseLoginEmail
          ? "Thư sẽ gửi về email đăng nhập nếu email đó đã xác minh; nếu chưa, bạn chỉ xem thông báo trên cổng."
          : "Bạn sẽ không nhận email của trường nữa (vẫn xem thông báo trên cổng).",
      label: "Mật khẩu hiện tại",
      kind: "password",
      required: true,
      confirmLabel: "Xoá email",
      tone: "danger",
    });
    if (password === null) return;
    await run(() => removeNotifyEmail(password), "Đã xoá email nhận thông báo");
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        {student
          ? `Em nhận email nhắc sự kiện, thông báo quan trọng và bài ôn tập mới mở. Thư chỉ gửi sau khi em bấm link xác minh. Email đã xác minh cũng dùng được để tự lấy lại mật khẩu (sau ${STUDENT_RESET_WAIT_HOURS} giờ kể từ lúc xác minh). Thêm, đổi hay xoá email đều phải nhập lại mật khẩu.`
          : "Thư chỉ gửi tới địa chỉ đã xác minh. Email đã xác minh cũng nhận link quên mật khẩu và thư báo khi mật khẩu được đổi (dùng được khi bàn giao tài khoản). Thêm, đổi hay xoá email phải nhập lại mật khẩu. Đã liên kết Telegram thì chỉ thông báo quan trọng đi thêm qua email (trừ khi bạn chọn nhận cả tin thường)."}
      </p>
      {status.state === "paused" && (
        <Alert tone="danger" title="Đang tạm ngừng gửi email">
          Địa chỉ {status.current ?? status.notifyEmail} không nhận được thư nhiều lần. Kiểm tra lại địa chỉ rồi xác minh lại.
        </Alert>
      )}
      {status.current && status.state !== "paused" && (
        <p className="text-sm">
          Đang gửi tới <span className="font-medium">{status.current}</span>
          {status.source === "login" ? " (email đăng nhập)" : ""}.
        </p>
      )}
      {status.notifyEmail && status.notifyEmailVerified && status.resetReadyAt && (
        <p className="text-sm text-muted">
          Email này dùng được để lấy lại mật khẩu từ {formatDateTime(status.resetReadyAt)}. Trước lúc đó, nếu quên mật khẩu {you} nhờ giáo viên chủ nhiệm.
        </p>
      )}
      {status.notifyEmail && !status.notifyEmailVerified && (
        <Alert tone="warning" title="Chưa xác minh">
          Đã gửi link xác minh tới {status.notifyEmail}. Mở thư và bấm link (hạn 24 giờ); không thấy thì xem thư mục Spam hoặc gửi lại.
        </Alert>
      )}
      {status.loginEmail && !status.loginEmailVerified && !status.notifyEmailVerified && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">
            Email đăng nhập {student ? "do trường cấp " : ""}
            {status.loginEmail} chưa xác minh.
          </span>
          <Button size="sm" variant="secondary" loading={pending} onClick={() => run(verifyLoginEmail, "Đã gửi link xác minh tới email đăng nhập")}>
            Xác minh email đăng nhập
          </Button>
        </div>
      )}
      {editing ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label={student ? "Email của em" : "Email nhận thông báo"} hint={student ? "Có thể là email của em hoặc của cha mẹ" : "Ví dụ email cá nhân, nếu không muốn nhận ở email đăng nhập"} className="min-w-64 flex-1">
            {(p) => <Input {...p} type="email" autoComplete="email" maxLength={150} value={email} onChange={(e) => setEmail(e.target.value)} required />}
          </Field>
          <Button type="submit" loading={pending}>
            Gửi link xác minh
          </Button>
          {(status.notifyEmail || status.current) && (
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Huỷ
            </Button>
          )}
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            {status.notifyEmail ? "Đổi email" : "Dùng email khác"}
          </Button>
          {status.notifyEmail && !status.notifyEmailVerified && (
            <Button size="sm" variant="secondary" loading={pending} onClick={() => run(resendNotifyEmail, "Đã gửi lại link xác minh")}>
              Gửi lại link
            </Button>
          )}
          {status.notifyEmail && (
            <Button size="sm" variant="ghost" onClick={remove} disabled={pending}>
              Xoá email
            </Button>
          )}
        </div>
      )}
      {!student && status.canUseNotifyForLogin && status.notifyEmail && <LoginUseBlock status={status} onChanged={onChanged} />}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

// Bổ sung bước 43: nhân sự dùng email cá nhân đã xác minh để đăng nhập (song song với tài khoản được cấp), ví dụ khi tài
// khoản được bàn giao. Bật/tắt đều phải nhập lại mật khẩu; cả hai hộp thư nhận thư báo.
function LoginUseBlock({ status, onChanged }: { status: NotifyEmailDto; onChanged: () => void }) {
  const toast = useToast();
  const promptFor = usePrompt();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enable = !status.notifyLogin;

  async function toggle() {
    const password = await promptFor({
      title: enable ? "Dùng email này để đăng nhập?" : "Thôi dùng email này để đăng nhập?",
      message: enable
        ? `Bạn sẽ đăng nhập được bằng ${status.notifyEmail} (cùng mật khẩu hiện tại). Tài khoản được cấp${status.loginEmail ? ` (${status.loginEmail})` : ""} vẫn đăng nhập được như cũ.`
        : `Bạn vẫn đăng nhập bằng tài khoản được cấp; ${status.notifyEmail} vẫn nhận thông báo và thư quên mật khẩu.`,
      label: "Mật khẩu hiện tại",
      kind: "password",
      required: true,
      confirmLabel: enable ? "Bật đăng nhập bằng email này" : "Tắt",
    });
    if (password === null) return;
    setPending(true);
    setError(null);
    try {
      await setNotifyLogin(enable, password);
      toast.success(enable ? `Từ giờ bạn đăng nhập được bằng ${status.notifyEmail}` : "Đã thôi dùng email này để đăng nhập");
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Đăng nhập bằng email này</span>
        <Badge tone={status.notifyLogin ? "success" : "neutral"}>{status.notifyLogin ? "Đang bật" : "Đang tắt"}</Badge>
      </div>
      <p className="text-muted">
        {status.notifyLogin
          ? `Bạn đăng nhập được bằng ${status.notifyEmail} hoặc tài khoản được cấp, cùng một mật khẩu.`
          : "Bật để đăng nhập bằng email của chính bạn (hữu ích khi tài khoản được bàn giao). Tài khoản được cấp vẫn dùng được."}
      </p>
      <Button size="sm" variant="secondary" loading={pending} onClick={toggle}>
        {status.notifyLogin ? "Thôi dùng để đăng nhập" : "Dùng email này để đăng nhập"}
      </Button>
      {error && <p className="text-danger">{error}</p>}
    </div>
  );
}

function PreferencesBlock({
  prefs,
  telegramLinked,
  student,
  onSaved,
}: {
  prefs: NotificationPreferencesDto;
  telegramLinked: boolean;
  student: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(prefs.categories.map((c) => [c.category, c.emailEnabled])));
  const [alsoRegular, setAlsoRegular] = useState(prefs.alsoRegular);
  const [ownQuiet, setOwnQuiet] = useState(prefs.quietStart !== null);
  const [quietStart, setQuietStart] = useState(prefs.quietStart ?? "21:00");
  const [quietEnd, setQuietEnd] = useState(prefs.quietEnd ?? "06:00");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setPending(true);
    setError(null);
    try {
      await saveNotificationPreferences({
        categories: prefs.categories
          .filter((c) => c.optOut && !c.managedElsewhere)
          .map((c) => ({ category: c.category as EmailCategory, emailEnabled: enabled[c.category] ?? true })),
        alsoRegular,
        quietStart: ownQuiet ? quietStart : null,
        quietEnd: ownQuiet ? quietEnd : null,
      });
      toast.success("Đã lưu cài đặt nhận thông báo");
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4 border-t border-border pt-4">
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold text-navy">Loại tin gửi qua email</legend>
        {prefs.categories.map((c) =>
          c.managedElsewhere ? (
            <div key={c.category} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>{c.name}</span>
              <span className="text-muted">
                {c.emailEnabled ? "Đang nhận qua email" : "Không qua email"} · chỉnh ở mục {c.category === "brief" ? "Bản tin sáng" : "Bản tin việc"} trên trang này
              </span>
            </div>
          ) : (
            <Checkbox
              key={c.category}
              label={c.name}
              description={c.optOut ? undefined : "Thư bắt buộc theo vai trò, không tắt được"}
              checked={c.optOut ? (enabled[c.category] ?? true) : true}
              disabled={!c.optOut}
              onChange={(e) => setEnabled((s) => ({ ...s, [c.category]: e.target.checked }))}
            />
          ),
        )}
      </fieldset>
      {!student && (
        <Checkbox
          label="Nhận cả tin thường qua email"
          description={telegramLinked ? "Mặc định: đã liên kết Telegram thì chỉ tin quan trọng đi thêm qua email." : "Có tác dụng khi bạn đã liên kết Telegram."}
          checked={alsoRegular}
          onChange={(e) => setAlsoRegular(e.target.checked)}
        />
      )}
      <div className="space-y-2">
        <Checkbox
          label="Đặt giờ yên lặng riêng"
          description="Trong khoảng này thư được dời tới lúc hết giờ yên lặng (nhắc sự kiện sắp bắt đầu vẫn gửi). Không chọn: theo giờ chung của trường."
          checked={ownQuiet}
          onChange={(e) => setOwnQuiet(e.target.checked)}
        />
        {ownQuiet && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Từ" hint="Giờ Việt Nam, 24 giờ">
              {(p) => <TimeInput {...p} value={quietStart} onValueChange={setQuietStart} />}
            </Field>
            <Field label="Đến" hint="Giờ Việt Nam, 24 giờ">
              {(p) => <TimeInput {...p} value={quietEnd} onValueChange={setQuietEnd} />}</Field>
          </div>
        )}
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <Button onClick={save} loading={pending}>
        Lưu cài đặt
      </Button>
    </div>
  );
}
