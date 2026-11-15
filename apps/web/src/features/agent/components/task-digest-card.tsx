"use client";

import { DELIVERY_CHANNEL_NAMES, DELIVERY_CHANNELS, type DeliveryChannel, type TaskDigestPreferenceDto } from "@pvh/shared";
import { useState } from "react";
import { formatIsoDay } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { Badge, Button, Card, Checkbox, ErrorState, Field, Select, useToast } from "@/shared/ui";
import { getTaskDigestPreference, saveTaskDigestPreference } from "../api/proactive-api";

// Bước 39: bản tin việc hằng tuần cho người giao việc (sáng thứ Hai): tiến độ theo tổ, nút nhắc người chưa xong.
// Chỉ hiện với người có quyền giao việc.
export function TaskDigestCard() {
  const { data, error, reload } = useData(getTaskDigestPreference, null);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data?.available) return null;
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-navy">Bản tin việc đã giao</h2>
        <Badge tone={data.enabled ? "success" : "neutral"}>{data.enabled ? "Đang bật, 07:00 thứ Hai" : "Đang tắt"}</Badge>
      </div>
      <DigestForm key={`${data.enabled}-${data.channel}`} pref={data} onSaved={reload} />
    </Card>
  );
}

function DigestForm({ pref, onSaved }: { pref: TaskDigestPreferenceDto; onSaved: () => void }) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(pref.enabled);
  const [channel, setChannel] = useState<DeliveryChannel>(pref.channel);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setPending(true);
    setError(null);
    try {
      await saveTaskDigestPreference({ enabled, channel });
      toast.success(enabled ? "Đã bật bản tin việc hằng tuần" : "Đã tắt bản tin việc hằng tuần");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  const changed = enabled !== pref.enabled || channel !== pref.channel;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        7:00 sáng thứ Hai, nếu bạn có việc giao cho nhiều người còn mở, Trợ lý AI gửi tiến độ từng việc (số đã xong, tổ còn bao nhiêu
        người). Trên Telegram có nút nhắc người chưa xong (mỗi việc tối đa một lần mỗi ngày); lời nhắc không kèm tên người khác hay
        nội dung bài nộp.{pref.isDefault && " Bạn đang dùng cài đặt mặc định (bật)."}
      </p>
      <Checkbox label="Nhận bản tin việc hằng tuần" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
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
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={save} loading={pending} disabled={!changed && !pref.isDefault}>
          Lưu
        </Button>
        {pref.lastSentOn && <span className="text-xs text-muted">Gửi gần nhất: {formatIsoDay(pref.lastSentOn)}</span>}
      </div>
    </div>
  );
}
