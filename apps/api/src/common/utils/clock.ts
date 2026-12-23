// Cột `time` (giờ trong ngày, giờ VN): Prisma đọc/ghi bằng Date ở ngày 1970-01-01 UTC; phần còn lại của mã dùng chuỗi "HH:mm".
export const clockText = (value: Date | null): string | null => value?.toISOString().slice(11, 16) ?? null;

export const clockValue = (text: string | null): Date | null => (text ? new Date(`1970-01-01T${text}:00.000Z`) : null);
