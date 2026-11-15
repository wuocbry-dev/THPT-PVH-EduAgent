"use client";

import type { AssistantMode, AssistantPageKind } from "@pvh/shared";
import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

// Bước 42 – ngữ cảnh trang của chatbot. Mỗi trang tự khai qua useAssistantPage (không đoán từ URL). Máy chủ chỉ nhận
// { kind, id }; `title` chỉ để hiện "Đang xem: …" trong ngăn chat, không bao giờ gửi lên.
export interface AssistantPage {
  kind: AssistantPageKind;
  id?: string;
  title?: string;
}

// Trang công khai mở bởi người đã đăng nhập (vd. tài liệu thư viện của học sinh): bong bóng dùng chế độ của người đó.
export interface AssistantViewer {
  userId: string;
  mode: AssistantMode;
  permissions: readonly string[];
}

interface PageState {
  page: AssistantPage | null;
  viewer: AssistantViewer | null;
}

const EMPTY: PageState = { page: null, viewer: null };
const ValueContext = createContext<PageState>(EMPTY);
// Hàm đặt giá trị ổn định (setState của React) để effect của trang không chạy lại vô hạn.
const SetContext = createContext<Dispatch<SetStateAction<PageState>> | null>(null);

export function AssistantPageProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PageState>(EMPTY);
  return (
    <SetContext.Provider value={setState}>
      <ValueContext.Provider value={state}>{children}</ValueContext.Provider>
    </SetContext.Provider>
  );
}

// Khai trang đang xem (gọi trong component client của trang). Rời trang/ẩn trang (Activity) thì xoá.
export function useAssistantPage(page: AssistantPage | null, viewer: AssistantViewer | null = null): void {
  const set = useContext(SetContext);
  const key = page ? JSON.stringify([page.kind, page.id ?? null, page.title ?? null, viewer]) : "";
  useEffect(() => {
    if (!set || !key) return;
    const [kind, id, title, who] = JSON.parse(key) as [AssistantPageKind, string | null, string | null, AssistantViewer | null];
    set({ page: { kind, id: id ?? undefined, title: title ?? undefined }, viewer: who });
    return () => set(EMPTY);
  }, [set, key]);
}

export function useAssistantPageValue(): PageState {
  return useContext(ValueContext);
}

// Dùng được trong Server Component: khai ngữ cảnh trang mà không vẽ gì.
export function AssistantPageMark({ page, viewer = null }: { page: AssistantPage | null; viewer?: AssistantViewer | null }) {
  useAssistantPage(page, viewer);
  return null;
}
