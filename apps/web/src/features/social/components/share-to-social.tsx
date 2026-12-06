"use client";

import { Share2 } from "lucide-react";
import Link from "next/link";
import { formatDateTime } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { buttonStyles } from "@/shared/ui";
import { getMe, getSocialSource } from "../api/social-api";
import { TargetBadges } from "./social-status";

async function load(postId: string) {
  const me = await getMe();
  if (!me.permissions.includes("social:publish")) return null;
  return getSocialSource({ kind: "POST", id: postId });
}

// Lối vào ở trang quản lý bài: bài đã đăng hoặc đã hẹn, người có social:publish. Bài đã chia sẻ thì hiện trạng thái + liên kết.
export function ShareToSocial({ postId }: { postId: string }) {
  const base = usePortalBase();
  const { data } = useData(load, postId);
  if (!data) return null;
  return (
    <div className="space-y-2 rounded-2xl border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`${base}/mang-xa-hoi/moi?bai=${postId}`} className={buttonStyles({ variant: "secondary", size: "sm" })}>
          <Share2 aria-hidden className="size-4" /> Chia sẻ lên mạng xã hội
        </Link>
        {data.shares.length === 0 && <span className="text-muted">Bài chưa được chia sẻ lên Facebook/Zalo.</span>}
      </div>
      {data.shares.length > 0 && (
        <ul className="space-y-1.5">
          {data.shares.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2">
              <Link href={`${base}/mang-xa-hoi/${s.id}`} className="text-primary underline">
                {s.publishAt ? formatDateTime(s.publishAt) : "Nháp"}
              </Link>
              <TargetBadges targets={s.targets} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
