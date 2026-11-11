// Ghép lớp CSS, bỏ giá trị rỗng/false.
export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

// Người gọi đã truyền lớp tiện ích có tiền tố này chưa (không tính lớp có biến thể như md:, hover:)?
// Dùng để chỉ thêm giá trị mặc định (w-full, h-11…) khi người gọi chưa tự đặt, vì cn() không gộp lớp trùng thuộc tính.
export function hasUtility(className: string | undefined, ...prefixes: string[]): boolean {
  if (!className) return false;
  return className.split(/\s+/).some((token) => prefixes.some((p) => token.startsWith(p)));
}
