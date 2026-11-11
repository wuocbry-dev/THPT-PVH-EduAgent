"use client";

import type { ReactNode } from "react";
import { ConfirmProvider } from "./confirm";
import { PromptProvider } from "./prompt";
import { ToastProvider } from "./toast";

// Bọc toàn ứng dụng (layout gốc): thông báo ngắn, hộp xác nhận và hộp nhập dùng chung.
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <PromptProvider>{children}</PromptProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}
