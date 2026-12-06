import { SOCIAL_CHANNEL_NAMES, SOCIAL_STATUS_NAMES, type SocialStatus, type SocialTargetDto } from "@pvh/shared";
import { Badge, type BadgeTone } from "@/shared/ui";

export const STATUS_TONE: Record<SocialStatus, BadgeTone> = {
  DRAFT: "neutral",
  SCHEDULED: "primary",
  PUBLISHING: "primary",
  PUBLISHED: "success",
  REMINDED: "warning",
  FAILED: "danger",
  SKIPPED: "warning",
  CANCELLED: "neutral",
  REMOVED: "neutral",
};

export function SocialStatusBadge({ status }: { status: SocialStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{SOCIAL_STATUS_NAMES[status]}</Badge>;
}

// Trạng thái từng kênh: "Facebook: Đã đăng", "Zalo: Chờ đăng tay"…
export function TargetBadges({ targets }: { targets: Pick<SocialTargetDto, "channel" | "status">[] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {targets.map((t) => (
        <Badge key={t.channel} tone={STATUS_TONE[t.status]}>
          {SOCIAL_CHANNEL_NAMES[t.channel]}: {SOCIAL_STATUS_NAMES[t.status]}
        </Badge>
      ))}
    </span>
  );
}
