import { CHAT_STORAGE_PREFIX, chatStorageKey, trimChatHistory, type AssistantMode, type StoredChatTurn } from "@pvh/shared";

// Bước 42 – lịch sử chatbot CHỈ ở sessionStorage của tab này (máy chủ không lưu nội dung): khoá theo id người dùng + chế độ,
// giữ qua chuyển trang/tải lại, đóng tab là mất. Mọi truy cập bọc try/catch (trình duyệt chặn bộ nhớ thì chỉ không lưu).

export function loadChat(userId: string | null, mode: AssistantMode): StoredChatTurn[] {
  try {
    const raw = window.sessionStorage.getItem(chatStorageKey(userId, mode));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const turns = parsed.filter(
      (t): t is StoredChatTurn =>
        typeof t === "object" && t !== null && (t.role === "user" || t.role === "assistant") && typeof t.text === "string" && typeof t.at === "number",
    );
    return trimChatHistory(turns);
  } catch {
    return [];
  }
}

export function saveChat(userId: string | null, mode: AssistantMode, turns: StoredChatTurn[]): void {
  try {
    const key = chatStorageKey(userId, mode);
    const kept = trimChatHistory(turns);
    if (kept.length === 0) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // bỏ qua: không lưu được thì cuộc trò chuyện chỉ sống trong trang
  }
}

// Đăng xuất / hết phiên: xoá mọi khoá "pvh-chat:" (mọi tài khoản, mọi chế độ) trước khi tải lại trang.
export function clearChatStorage(): void {
  try {
    const store = window.sessionStorage;
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key?.startsWith(CHAT_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // bỏ qua
  }
}
