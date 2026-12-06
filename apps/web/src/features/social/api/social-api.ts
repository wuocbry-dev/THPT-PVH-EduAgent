import type {
  AuthMeDto,
  BuiltinOccasionStateDto,
  CustomOccasionDto,
  OccasionTone,
  SchoolProfileDto,
  SocialAccountDto,
  SocialAccountsDto,
  SocialAiMode,
  SocialAiTextResultDto,
  SocialCalendarDto,
  SocialCardFields,
  SocialCardPreviewDto,
  SocialMotif,
  SocialOccasionRef,
  SocialPrepareResultDto,
  SocialSuggestionDto,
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
  cardMotif: SocialMotif | null;
  occasion: SocialOccasionRef | null;
}

// Một đặc tả ảnh thẻ gửi lên để vẽ (POST /social/cards, /social/cards/variants).
export interface SocialCardBody {
  template: SocialCardTemplate;
  fields: SocialCardFields;
  photoMediaId: string | null;
  sourcePostId: string | null;
  motif?: SocialMotif | null;
  tone?: OccasionTone | null;
}

export interface CustomOccasionInput {
  title: string;
  calendar: "SOLAR" | "LUNAR";
  month: number;
  day: number;
  year: number | null;
  tone: OccasionTone;
  motif: SocialMotif;
  note: string | null;
  enabled: boolean;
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
export const renderSocialCard = (body: SocialCardBody) => api<SocialCardResultDto>("/social/cards", json("POST", body));
export const previewSocialCards = (cards: SocialCardBody[]) => api<SocialCardPreviewDto>("/social/cards/variants", json("POST", { cards }));
export const writeSocialText = (body: {
  source: SocialSourceInput;
  channels: SocialChannel[];
  hint: string | null;
  mode: SocialAiMode;
  currentText?: { facebookText: string | null; zaloTitle: string | null; zaloText: string | null } | null;
  occasion?: SocialOccasionRef | null;
  photoMediaIds?: string[];
}) => api<SocialAiTextResultDto>("/social/posts/ai-text", json("POST", body));
export const createSocialPost = (body: SocialPostInput & { source: SocialSourceInput }) => api<SocialPostDto>("/social/posts", json("POST", body));
export const updateSocialPost = (id: string, body: Partial<SocialPostInput>) => api<SocialPostDto>(`/social/posts/${id}`, json("PATCH", body));
export const scheduleSocialPost = (id: string, body: { publishAt?: string; now?: boolean; confirmReshare?: boolean }) =>
  api<SocialPostDto>(`/social/posts/${id}/schedule`, json("POST", body));
export const cancelSocialPost = (id: string) => api<SocialPostDto>(`/social/posts/${id}/cancel`, json("POST", {}));
export const removeFromFacebook = (id: string) => api<SocialPostDto>(`/social/posts/${id}/targets/facebook`, json("DELETE"));
export const markZaloDone = (id: string, url: string | null) => api<SocialPostDto>(`/social/posts/${id}/targets/zalo/done`, json("POST", { url }));
export const skipZalo = (id: string) => api<SocialPostDto>(`/social/posts/${id}/targets/zalo/skip`, json("POST", {}));

// ── Lịch nội dung, dịp lễ, hồ sơ trường (bước 55) ──
export const getSocialCalendar = ({ from, to, all }: { from: string; to: string; all?: boolean }) =>
  api<SocialCalendarDto>(`/social/occasions?from=${from}&to=${to}${all ? "&all=true" : ""}`);
export const createOccasion = (body: CustomOccasionInput) => api<CustomOccasionDto>("/social/occasions/custom", json("POST", body));
export const updateOccasion = (id: string, body: Partial<CustomOccasionInput>) => api<CustomOccasionDto>(`/social/occasions/custom/${id}`, json("PATCH", body));
export const deleteOccasion = (id: string) => api<void>(`/social/occasions/custom/${id}`, json("DELETE"));
export const toggleBuiltinOccasion = (key: string, enabled: boolean) => api<BuiltinOccasionStateDto>(`/social/occasions/builtin/${key}`, json("PUT", { enabled }));
export const dismissOccasion = (ref: SocialOccasionRef) => api<SocialSuggestionDto[]>("/social/occasions/dismiss", json("POST", ref));
export const prepareOccasionPost = (body: SocialOccasionRef & { suggestionId?: string | null; channels?: SocialChannel[] }) =>
  api<SocialPrepareResultDto>("/social/occasions/prepare", json("POST", body));
export const getSchoolProfile = () => api<SchoolProfileDto>("/social/school-profile");
export const saveSchoolProfile = (body: Partial<Omit<SchoolProfileDto, "updatedAt" | "updatedByName">>) => api<SchoolProfileDto>("/social/school-profile", json("PUT", body));
