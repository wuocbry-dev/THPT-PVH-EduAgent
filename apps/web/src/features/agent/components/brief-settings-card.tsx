"use client";

import { BRIEF_PROFILE_NAMES, DELIVERY_CHANNEL_NAMES, DELIVERY_CHANNELS, type BriefPreferenceDto, type BriefPreviewDto, type DeliveryChannel } from "@pvh/shared";
import { useState } from "react";
import { useData } from "@/shared/lib/use-data";
import { formatIsoDay } from "@/shared/lib/format";
import { Badge, Button, Card, Checkbox, Dialog, ErrorState, Field, Select, Skeleton, TimeInput, useToast } from "@/shared/ui";
import { getBriefPreference, getBriefPreview, saveBriefPreference } from "../api/proactive-api";

// Bước 38: bản tin sáng theo vai trò – mỗi người tự bật/tắt, chọn giờ và nơi nhận (trang Tài khoản của cổng nhân sự).
export function BriefSettingsCard() {
  const { data, error, reload } = useData(getBriefPreference, null);
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-navy">Bản tin sáng</h2>
        {data?.profile && <Badge tone={data.enabled ? "success" : "neutral"}>{data.enabled ? `Đang bật, ${data.time}` : "Đang tắt"}</Badge>}
      </div>
      {error && <ErrorState message={error} onRetry={reload} />}
      {!data && !error && <Skeleton lines={3} />}
      {data && !data.profile && (
        <p className="text-sm text-muted">Vai trò của bạn chưa có bản tin sáng (hiện có cho Ban giám hiệu, quản trị hệ thống và giáo viên).</p>
      )}
      {data?.profile && <BriefForm key={`${data.enabled}-${data.time}-${data.channel}`} pref={data} onSaved={reload} />}
    </Card>
  );
}

function BriefForm({ pref, onSaved }: { pref: BriefPreferenceDto; onSaved: () => void }) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(pref.enabled);
  const [time, setTime] = useState(pref.time);
  const [channel, setChannel] = useState<DeliveryChannel>(pref.channel);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<BriefPreviewDto | null>(null);
  const [previewing, setPreviewing] = useState(false);

  async function save() {
    setPending(true);
    setError(null);
    try {
      await saveBriefPreference({ enabled, time, channel });
      toast.success(enabled ? `Đã bật bản tin sáng lúc ${time}` : "Đã tắt bản tin sáng");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  async function showPreview() {
    setPreviewing(true);
    try {
      setPreview(await getBriefPreview());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewing(false);
    }
  }

  const changed = enabled !== pref.enabled || time !== pref.time || channel !== pref.channel;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Mỗi sáng (trừ Chủ nhật và ngày nghỉ của trường), Trợ lý AI gửi bạn tóm tắt việc cần chú ý theo vai trò{" "}
        {BRIEF_PROFILE_NAMES[pref.profile!].toLowerCase()}. Khi Trợ lý AI tạm dừng hoặc hết hạn mức, bạn vẫn nhận bản gạch đầu dòng.
        {pref.isDefault && " Bạn đang dùng cài đặt mặc định của vai trò."}
      </p>
      <Checkbox label="Nhận bản tin sáng" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Giờ gửi" hint="Giờ Việt Nam, 24 giờ">
          {(p) => <TimeInput {...p} value={time} onValueChange={setTime} disabled={!enabled} />}
        </Field>
        <Field
          label="Nhận ở"
          hint={
            channel === "email"
              ? "Email chỉ có số lượng từng mục và liên kết vào cổng, gửi tới email nhận thông báo đã xác minh (mục Nhận thông báo qua email)."
              : pref.telegramLinked
                ? undefined
                : "Chưa liên kết Telegram: bản tin vào hộp thông báo trên web."
          }
        >
          {(p) => (
            <Select {...p} value={channel} onChange={(e) => setChannel(e.target.value as DeliveryChannel)} disabled={!enabled}>
              {DELIVERY_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {DELIVERY_CHANNEL_NAMES[c]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={save} loading={pending} disabled={!changed && !pref.isDefault}>
          Lưu
        </Button>
        <Button variant="secondary" onClick={showPreview} loading={previewing}>
          Xem thử hôm nay
        </Button>
        {pref.lastSentOn && <span className="text-xs text-muted">Gửi gần nhất: {formatIsoDay(pref.lastSentOn)}</span>}
      </div>
      <Dialog open={preview !== null} onClose={() => setPreview(null)} title={preview?.title ?? "Bản tin sáng"} size="md">
        {preview && (
          <div className="space-y-4">
            <p className="text-sm text-muted">Bản gạch đầu dòng theo dữ liệu lúc này (bản thật có thể được Trợ lý AI viết lại cho dễ đọc).</p>
            {preview.sections.map((s) => (
              <div key={s.key}>
                <h3 className="text-sm font-semibold text-navy">{s.title}</h3>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                  {s.items.map((item, i) => (
                    <li key={i} className={item.startsWith("  ") ? "list-none pl-2 text-muted" : undefined}>
                      {item.trim()}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
