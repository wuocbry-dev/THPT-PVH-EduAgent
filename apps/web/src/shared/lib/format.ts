const TIME_ZONE = "Asia/Ho_Chi_Minh";
// Việt Nam không đổi giờ theo mùa: luôn UTC+7.
const VN_OFFSET = "+07:00";

const PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// Ngày giờ theo Asia/Ho_Chi_Minh, tách sẵn từng phần (không phụ thuộc ngôn ngữ/múi giờ của máy).
function vnParts(iso: string | Date) {
  const get = Object.fromEntries(PARTS.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { y: get.year!, m: get.month!, d: get.day!, h: get.hour!, min: get.minute! };
}

// Giờ hiển thị theo Asia/Ho_Chi_Minh; API lưu và trả về ISO string (UTC). Quy ước: dd/MM/yyyy, HH:mm (24 giờ, không giây).
export function formatDate(iso: string | Date): string {
  const p = vnParts(iso);
  return `${p.d}/${p.m}/${p.y}`;
}

export function formatTime(iso: string | Date): string {
  const p = vnParts(iso);
  return `${p.h}:${p.min}`;
}

export function formatDateTime(iso: string | Date): string {
  const p = vnParts(iso);
  return `${p.d}/${p.m}/${p.y} ${p.h}:${p.min}`;
}

// "yyyy-MM-dd" (giá trị ô ngày) → "dd/MM/yyyy".
export function formatIsoDay(day: string): string {
  const [y, m, d] = day.split("-");
  return y && m && d ? `${d}/${m}/${y}` : day;
}

// Hôm nay theo giờ Việt Nam, dạng "yyyy-MM-dd".
export function vnToday(): string {
  const p = vnParts(new Date());
  return `${p.y}-${p.m}-${p.d}`;
}

// ISO (UTC) → giá trị ô ngày giờ "yyyy-MM-ddTHH:mm" theo giờ Việt Nam.
export function toDateTimeLocal(iso: string): string {
  const p = vnParts(iso);
  return `${p.y}-${p.m}-${p.d}T${p.h}:${p.min}`;
}

// Giá trị ô ngày giờ "yyyy-MM-ddTHH:mm" (giờ Việt Nam) → ISO UTC gửi lên API.
export const fromDateTimeLocal = (value: string) => new Date(`${value}:00${VN_OFFSET}`).toISOString();

// ISO (UTC) → ngày "yyyy-MM-dd" theo giờ Việt Nam (giá trị ô ngày).
export const toIsoDay = (iso: string) => toDateTimeLocal(iso).slice(0, 10);
