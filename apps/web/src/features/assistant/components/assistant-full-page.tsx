"use client";

import type { AssistantMode } from "@pvh/shared";
import { useState } from "react";
import { AssistantPanel } from "./assistant-panel";
import { DevUserPicker } from "./dev-user-picker";

// Trang toàn màn hình (/…/tro-ly-ai, /hoc-sinh/hoi-bai): cùng khung với bong bóng (bong bóng ẩn ở trang này).
export function AssistantFullPage({ mode, userId, permissions }: { mode: AssistantMode; userId: string; permissions: readonly string[] }) {
  const [devUserEmail, setDevUserEmail] = useState("");
  return (
    <AssistantPanel
      mode={mode}
      userId={userId}
      permissions={permissions}
      variant="page"
      devUserEmail={devUserEmail || undefined}
      header={mode === "staff" ? <DevUserPicker value={devUserEmail} onChange={setDevUserEmail} /> : undefined}
    />
  );
}
