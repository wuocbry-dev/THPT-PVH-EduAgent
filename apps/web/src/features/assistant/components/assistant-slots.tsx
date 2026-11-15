import { PORTAL_INFO, type AssistantMode, type AuthMeDto, type Portal } from "@pvh/shared";
import { cookies } from "next/headers";
import type { AssistantViewer } from "@/shared/lib/assistant-page";
import { apiFetch, parseResponse } from "@/shared/lib/api-client";
import { serverApi } from "@/shared/lib/server-api";
import { AssistantBubble } from "./assistant-bubble";
import { AssistantFullPage } from "./assistant-full-page";

// Server Component: đọc phiên đăng nhập (cookie) nên phải đặt trong <Suspense>. Không nhập từ component client.

const modeOf = (me: AuthMeDto): AssistantMode => (me.roles.every((r) => r === "STUDENT") ? "study" : "staff");

// Bong bóng chat của một cổng: cổng học sinh mở "Hỏi bài", các cổng nhân sự mở Trợ lý AI.
export async function PortalAssistant({ portal }: { portal: Portal }) {
  const me = await currentUser();
  if (!me) return null;
  return <AssistantBubble mode={portal === "hoc-sinh" ? "study" : "staff"} userId={me.id} permissions={me.permissions} portalPath={PORTAL_INFO[portal].path} />;
}

// Trang toàn màn hình của trợ lý (cùng khung với bong bóng).
export async function AssistantScreen({ mode }: { mode: Exclude<AssistantMode, "public"> }) {
  const me = await serverApi<AuthMeDto>("/auth/me");
  return <AssistantFullPage mode={mode} userId={me.id} permissions={me.permissions} />;
}

// Trang công khai mở bởi người đã đăng nhập (tài liệu thư viện): bong bóng dùng chế độ của người đó và có ngữ cảnh trang.
export async function getAssistantViewer(): Promise<AssistantViewer | null> {
  const me = await currentUser();
  return me ? { userId: me.id, mode: modeOf(me), permissions: me.permissions } : null;
}

// Người đang đăng nhập, hoặc null (khách, phiên hết) – không chuyển tới trang đăng nhập như serverApi.
async function currentUser(): Promise<AuthMeDto | null> {
  const jar = await cookies();
  if (jar.size === 0) return null;
  try {
    const res = await apiFetch("/auth/me", { headers: { Cookie: jar.toString() } });
    return res.ok ? await parseResponse<AuthMeDto>(res) : null;
  } catch {
    return null;
  }
}
