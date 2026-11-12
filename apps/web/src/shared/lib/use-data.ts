"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Tải dữ liệu bằng hàm `load(arg)` (hàm module ổn định); gọi reload() sau mỗi thay đổi để tải lại.
// Tham số là object thì so theo NỘI DUNG (JSON), không theo tham chiếu: object tạo mới mỗi lần vẽ không làm tải lại vô hạn
// (từng làm trang Phân công gọi API liên tục tới khi bị chặn 429).
export function useData<A, T>(load: (arg: A) => Promise<T>, arg: A) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const key = typeof arg === "object" && arg !== null ? JSON.stringify(arg) : arg;
  const latest = useRef(arg);
  useEffect(() => {
    latest.current = arg;
  });

  useEffect(() => {
    let current = true;
    load(latest.current)
      .then((value) => {
        if (!current) return;
        setData(value);
        setError(null);
      })
      .catch((err) => current && setError(errorText(err)));
    return () => {
      current = false;
    };
  }, [load, key, version]);

  // reload ổn định giữa các lần vẽ (dùng được trong deps của useEffect/setInterval).
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, setError, reload };
}
