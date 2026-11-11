"use client";

import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "./button";
import { DateInput } from "./date-input";
import { Dialog } from "./dialog";
import { Input, Textarea } from "./field";
import { PasswordInput } from "./password-input";

export interface PromptOptions {
  title: string;
  message?: ReactNode;
  // Nhãn của ô nhập (mặc định dùng tiêu đề).
  label?: string;
  hint?: string;
  defaultValue?: string;
  // text: một dòng; textarea: lý do/ghi chú dài; password: mật khẩu (che chữ); date: ngày (giá trị "yyyy-MM-dd").
  kind?: "text" | "textarea" | "password" | "date";
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  confirmLabel?: string;
  tone?: "primary" | "danger";
}

// Trả về chuỗi đã nhập (đã cắt khoảng trắng hai đầu, trừ mật khẩu) hoặc null nếu người dùng huỷ.
type Prompt = (options: PromptOptions) => Promise<string | null>;

const PromptContext = createContext<Prompt | null>(null);

// Thay window.prompt() (nút OK/Cancel theo ngôn ngữ máy, mật khẩu hiện chữ rõ):
// `const promptFor = usePrompt(); const reason = await promptFor({ title: "Lý do từ chối", kind: "textarea", required: true });`
export function PromptProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<PromptOptions | null>(null);
  const [value, setValue] = useState("");
  const resolver = useRef<((v: string | null) => void) | null>(null);
  const formId = useId();
  const fieldId = useId();
  const hintId = useId();

  const prompt = useCallback<Prompt>((input) => {
    resolver.current?.(null);
    setOptions(input);
    setValue(input.defaultValue ?? "");
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  function settle(result: string | null) {
    resolver.current?.(result);
    resolver.current = null;
    setOptions(null);
  }

  const kind = options?.kind ?? "text";
  const common = {
    id: fieldId,
    required: options?.required,
    "aria-describedby": options?.hint ? hintId : undefined,
  };

  return (
    <PromptContext.Provider value={prompt}>
      {children}
      <Dialog
        open={options !== null}
        size="sm"
        onClose={() => settle(null)}
        title={options?.title ?? ""}
        description={options?.message}
        footer={
          <>
            <Button variant="secondary" onClick={() => settle(null)}>
              Huỷ
            </Button>
            <Button type="submit" form={formId} variant={options?.tone === "danger" ? "danger" : "primary"}>
              {options?.confirmLabel ?? "Đồng ý"}
            </Button>
          </>
        }
      >
        {options && (
          <form
            id={formId}
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              settle(kind === "password" ? value : value.trim());
            }}
          >
            <label htmlFor={fieldId} className="block text-sm font-medium">
              {options.label ?? options.title}
            </label>
            {kind === "textarea" ? (
              <Textarea {...common} data-autofocus value={value} maxLength={options.maxLength} minLength={options.minLength} onChange={(e) => setValue(e.target.value)} />
            ) : kind === "password" ? (
              <PasswordInput {...common} data-autofocus autoComplete="new-password" value={value} minLength={options.minLength} onChange={(e) => setValue(e.target.value)} />
            ) : kind === "date" ? (
              <DateInput {...common} value={value} onValueChange={setValue} />
            ) : (
              <Input {...common} data-autofocus value={value} maxLength={options.maxLength} minLength={options.minLength} onChange={(e) => setValue(e.target.value)} />
            )}
            {options.hint && (
              <p id={hintId} className="text-xs text-muted">
                {options.hint}
              </p>
            )}
          </form>
        )}
      </Dialog>
    </PromptContext.Provider>
  );
}

export function usePrompt(): Prompt {
  const prompt = useContext(PromptContext);
  if (!prompt) throw new Error("usePrompt cần nằm trong <AppProviders>");
  return prompt;
}
