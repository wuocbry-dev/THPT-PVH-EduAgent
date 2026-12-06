import type {
  AuthMeDto,
  SocialAccountDto,
  SocialAccountsDto,
  SocialAiDraftDto,
  SocialCardFields,
  SocialCardResultDto,
  SocialCardTemplate,
  SocialChannel,
  SocialPostDto,
  SocialPostListDto,
  SocialSourceKind,
  SocialSourcePreviewDto,
  SocialTab,
} from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export type SocialSourceInput = { kind: "POST"; postId: string } | { kind: "EVENT"; eventId: string } | { kind: "FREE" };

export interface SocialPostInput {
  channels: SocialChannel[];
  facebookText: string | null;
  zaloTitle: string | null;
  zaloText: string | null;
  template: SocialCardTemplate;
  cardFields: SocialCardFields;
  cardMediaId: string | null;
  photoMediaIds: string[];
}

// Quyền của người đang đăng nhập (chỉ để ẩn/hiện nút; API vẫn kiểm quyền).
export const getMe = () => api<AuthMeDto>("/auth/me");

// ── Kết nối Fanpage (Quản trị) ──
export const getSocialAccounts = () => api<SocialAccountsDto>("/social/accounts");
export const connectFacebook = (body: { pageId: string; token: string; confirmPassword: string }) => api<SocialAccountDto>("/social/accounts/facebook", json("PUT", body));
export const checkFacebook = () => api<SocialAccountDto>("/social/accounts/facebook/check", json("POST"));
export const disconnectFacebook = (confirmPassword: string) => api<void>("/social/accounts/facebook", json("DELETE", { confirmPassword }));

// ── Soạn, hẹn, đăng ──
export const listSocialPosts = ({ tab, page }: { tab: SocialTab; page: number }) => api<SocialPostListDto>(`/social/posts?tab=${tab}&page=${page}`);
export const getSocialPost = (id: string) => api<SocialPostDto>(`/social/posts/${id}`);
export const getSocialSource = ({ kind, id }: { kind: SocialSourceKind; id: string | null }) =>
  api<SocialSourcePreviewDto>(`/social/sources?kind=${kind}${id ? `&id=${id}` : ""}`);
export const renderSocialCard = (body: { template: SocialCardTemplate; fields: SocialCardFields; photoMediaId: string | null; sourcePostId: string | null }) =>
  api<SocialCardResultDto>("/social/cards", json("POST", body));
export const writeSocialText = (body: { source: SocialSourceInput; channels: SocialChannel[]; hint: string | null }) =>
  api<SocialAiDraftDto>("/social/posts/ai-text", json("POST", body));
export const createSocialPost = (body: SocialPostInput & { source: SocialSourceInput }) => api<SocialPostDto>("/social/posts", json("POST", body));
export const updateSocialPost = (id: string, body: Partial<SocialPostInput>) => api<SocialPostDto>(`/social/posts/${id}`, json("PATCH", body));
export const scheduleSocialPost = (id: string, body: { publishAt?: string; now?: boolean; confirmReshare?: boolean }) =>
  api<SocialPostDto>(`/social/posts/${id}/schedule`, json("POST", body));
export const cancelSocialPost = (id: string) => api<SocialPostDto>(`/social/posts/${id}/cancel`, json("POST", {}));
export const removeFromFacebook = (id: string) => api<SocialPostDto>(`/social/posts/${id}/targets/facebook`, json("DELETE"));
export const markZaloDone = (id: string, url: string | null) => api<SocialPostDto>(`/social/posts/${id}/targets/zalo/done`, json("POST", { url }));
export const skipZalo = (id: string) => api<SocialPostDto>(`/social/posts/${id}/targets/zalo/skip`, json("POST", {}));
