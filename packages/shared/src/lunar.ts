// Bước 55 – âm lịch Việt Nam (hàm thuần, không thư viện ngoài).
//
// Viết lại theo thuật toán của Hồ Ngọc Đức, "Thuật toán tính âm lịch" (Hồ Ngọc Đức, 2004, trang "Âm lịch Việt Nam",
// informatik.uni-leipzig.de/~duc/amlich/): tính điểm Sóc (trăng mới) và kinh độ Mặt Trời theo công thức thiên văn rút gọn
// (Jean Meeus, "Astronomical Algorithms"), ngày bắt đầu tháng âm là ngày chứa điểm Sóc theo giờ địa phương, tháng 11 âm
// lịch là tháng chứa Đông chí, năm có 13 tháng thì tháng nhuận là tháng đầu tiên sau tháng 11 không chứa Trung khí.
// Việt Nam dùng múi giờ +7 (VN_TIME_ZONE), nên kết quả có thể lệch Trung Quốc (+8) một ngày ở vài năm (vd. Tết 1985, 2007).
// Ngày đối chiếu với lịch đã công bố: unit test `apps/api/test/lunar.spec.ts`, nguồn ghi ở docs/TIEN-DO.md (bước 55).

export const VN_TIME_ZONE = 7;
// Khoảng năm hỗ trợ (đã đối chiếu thuật toán; ngoài khoảng → lỗi rõ ràng, không đoán).
export const LUNAR_MIN_YEAR = 1900;
export const LUNAR_MAX_YEAR = 2100;

export interface SolarDate {
  year: number;
  month: number; // 1–12
  day: number;
}

export interface LunarDate {
  year: number; // năm âm lịch (năm có mùng 1 Tết)
  month: number; // 1–12
  day: number; // 1–30
  leap: boolean; // tháng nhuận
}

export class LunarRangeError extends Error {}

const INT = Math.floor;
const PI = Math.PI;

function assertYear(year: number, label: string) {
  if (!Number.isInteger(year) || year < LUNAR_MIN_YEAR || year > LUNAR_MAX_YEAR) {
    throw new LunarRangeError(`${label} ${year} ngoài khoảng hỗ trợ ${LUNAR_MIN_YEAR}–${LUNAR_MAX_YEAR}`);
  }
}

// Số ngày Julius của một ngày dương lịch (lịch Gregory từ 15/10/1582).
export function jdFromDate(dd: number, mm: number, yy: number): number {
  const a = INT((14 - mm) / 12);
  const y = yy + 4800 - a;
  const m = mm + 12 * a - 3;
  let jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - INT(y / 100) + INT(y / 400) - 32045;
  if (jd < 2299161) jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - 32083;
  return jd;
}

export function jdToDate(jd: number): SolarDate {
  let b: number;
  let c: number;
  if (jd > 2299160) {
    const a = jd + 32044;
    b = INT((4 * a + 3) / 146097);
    c = a - INT((b * 146097) / 4);
  } else {
    b = 0;
    c = jd + 32082;
  }
  const d = INT((4 * c + 3) / 1461);
  const e = c - INT((1461 * d) / 4);
  const m = INT((5 * e + 2) / 153);
  return { day: e - INT((153 * m + 2) / 5) + 1, month: m + 3 - 12 * INT(m / 10), year: b * 100 + d - 4800 + INT(m / 10) };
}

// Thời điểm Sóc thứ k tính từ Sóc ngày 1/1/1900 (số ngày Julius, có phần lẻ, giờ UTC).
function newMoon(k: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const dr = PI / 180;
  let jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3; // dị thường trung bình của Mặt Trời
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3; // dị thường trung bình của Mặt Trăng
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3; // đối số vĩ độ của Mặt Trăng
  let c1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
  c1 = c1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
  c1 = c1 - 0.0004 * Math.sin(dr * 3 * Mpr);
  c1 = c1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
  c1 = c1 - 0.0074 * Math.sin(dr * (M - Mpr)) + 0.0004 * Math.sin(dr * (2 * F + M));
  c1 = c1 - 0.0004 * Math.sin(dr * (2 * F - M)) - 0.0006 * Math.sin(dr * (2 * F + Mpr));
  c1 = c1 + 0.001 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
  const deltaT = T < -11 ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3 : -0.000278 + 0.000265 * T + 0.000262 * T2;
  return jd1 + c1 - deltaT;
}

// Ngày (số ngày Julius, nguyên) chứa Sóc thứ k theo giờ địa phương.
function newMoonDay(k: number, tz: number): number {
  return INT(newMoon(k) + 0.5 + tz / 24);
}

// Kinh độ Mặt Trời (radian, 0..2π) tại thời điểm jdn (số ngày Julius, UTC).
function sunLongitudeAt(jdn: number): number {
  const T = (jdn - 2451545.0) / 36525;
  const T2 = T * T;
  const dr = PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  DL += (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.00029 * Math.sin(dr * 3 * M);
  let L = (L0 + DL) * dr;
  L = L - PI * 2 * INT(L / (PI * 2));
  return L;
}

// Cung hoàng đạo (0..11, mỗi cung 30°) của Mặt Trời lúc 0 giờ địa phương của ngày dayNumber.
function sunSector(dayNumber: number, tz: number): number {
  return INT((sunLongitudeAt(dayNumber - 0.5 - tz / 24) / PI) * 6);
}

// Ngày bắt đầu tháng 11 âm lịch (tháng chứa Đông chí) của năm dương lịch yy.
function lunarMonth11(yy: number, tz: number): number {
  const off = jdFromDate(31, 12, yy) - 2415021;
  const k = INT(off / 29.530588853);
  let nm = newMoonDay(k, tz);
  if (sunSector(nm, tz) >= 9) nm = newMoonDay(k - 1, tz);
  return nm;
}

// Vị trí tháng nhuận (tính từ tháng 11 âm lịch bắt đầu ngày a11) trong năm có 13 tháng.
function leapMonthOffset(a11: number, tz: number): number {
  const k = INT((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let last: number;
  let i = 1;
  let arc = sunSector(newMoonDay(k + i, tz), tz);
  do {
    last = arc;
    i++;
    arc = sunSector(newMoonDay(k + i, tz), tz);
  } while (arc !== last && i < 14);
  return i - 1;
}

export function solarToLunar(yy: number, mm: number, dd: number, tz = VN_TIME_ZONE): LunarDate {
  assertYear(yy, 'Năm dương lịch');
  const dayNumber = jdFromDate(dd, mm, yy);
  const k = INT((dayNumber - 2415021.076998695) / 29.530588853);
  let monthStart = newMoonDay(k + 1, tz);
  if (monthStart > dayNumber) monthStart = newMoonDay(k, tz);
  let a11 = lunarMonth11(yy, tz);
  let b11 = a11;
  let lunarYear: number;
  if (a11 >= monthStart) {
    lunarYear = yy;
    a11 = lunarMonth11(yy - 1, tz);
  } else {
    lunarYear = yy + 1;
    b11 = lunarMonth11(yy + 1, tz);
  }
  const day = dayNumber - monthStart + 1;
  const diff = INT((monthStart - a11) / 29);
  let leap = false;
  let month = diff + 11;
  if (b11 - a11 > 365) {
    const leapDiff = leapMonthOffset(a11, tz);
    if (diff >= leapDiff) {
      month = diff + 10;
      if (diff === leapDiff) leap = true;
    }
  }
  if (month > 12) month -= 12;
  if (month >= 11 && diff < 4) lunarYear -= 1;
  return { year: lunarYear, month, day, leap };
}

// Ngày bắt đầu (số ngày Julius) và số ngày của một tháng âm lịch; null nếu năm đó không có tháng nhuận này.
function lunarMonthSpan(lunarYear: number, lunarMonth: number, leap: boolean, tz: number): { start: number; length: number } | null {
  let a11: number;
  let b11: number;
  if (lunarMonth < 11) {
    a11 = lunarMonth11(lunarYear - 1, tz);
    b11 = lunarMonth11(lunarYear, tz);
  } else {
    a11 = lunarMonth11(lunarYear, tz);
    b11 = lunarMonth11(lunarYear + 1, tz);
  }
  const k = INT(0.5 + (a11 - 2415021.076998695) / 29.530588853);
  let off = lunarMonth - 11;
  if (off < 0) off += 12;
  if (b11 - a11 > 365) {
    const leapOff = leapMonthOffset(a11, tz);
    let leapMonth = leapOff - 2;
    if (leapMonth < 0) leapMonth += 12;
    if (leap && lunarMonth !== leapMonth) return null;
    if (leap || off >= leapOff) off += 1;
  } else if (leap) {
    return null;
  }
  const start = newMoonDay(k + off, tz);
  return { start, length: newMoonDay(k + off + 1, tz) - start };
}

function assertLunarInput(lunarYear: number, lunarMonth: number) {
  assertYear(lunarYear, 'Năm âm lịch');
  if (!Number.isInteger(lunarMonth) || lunarMonth < 1 || lunarMonth > 12) throw new LunarRangeError(`Tháng âm lịch ${lunarMonth} không hợp lệ (1–12)`);
}

// Số ngày của tháng âm lịch (29 hoặc 30); null nếu năm đó không có tháng nhuận được hỏi.
export function lunarMonthLength(lunarYear: number, lunarMonth: number, isLeapMonth = false, tz = VN_TIME_ZONE): number | null {
  assertLunarInput(lunarYear, lunarMonth);
  return lunarMonthSpan(lunarYear, lunarMonth, isLeapMonth, tz)?.length ?? null;
}

// Tháng nhuận của năm âm lịch (1–12), null nếu năm không nhuận.
export function leapMonthOf(lunarYear: number, tz = VN_TIME_ZONE): number | null {
  assertYear(lunarYear, 'Năm âm lịch');
  for (let m = 1; m <= 12; m++) if (lunarMonthSpan(lunarYear, m, true, tz)) return m;
  return null;
}

// Đổi ngày âm sang dương. Ngày âm không có trong tháng (ngày 30 của tháng thiếu chỉ có 29 ngày) → lấy NGÀY CUỐI THÁNG,
// vì dịp lặp hằng năm phải luôn có một ngày (vd. dịp riêng "30 tháng Chạp"). Giao thừa không dùng hàm này với ngày 30 mà
// tính "ngày trước mùng 1 Tết" (occasions.ts). Hỏi tháng nhuận mà năm đó không nhuận tháng ấy → lỗi.
export function lunarToSolar(lunarYear: number, lunarMonth: number, lunarDay: number, isLeapMonth = false, tz = VN_TIME_ZONE): SolarDate {
  assertLunarInput(lunarYear, lunarMonth);
  if (!Number.isInteger(lunarDay) || lunarDay < 1 || lunarDay > 30) throw new LunarRangeError(`Ngày âm lịch ${lunarDay} không hợp lệ (1–30)`);
  const span = lunarMonthSpan(lunarYear, lunarMonth, isLeapMonth, tz);
  if (!span) throw new LunarRangeError(`Năm âm lịch ${lunarYear} không có tháng ${lunarMonth} nhuận`);
  return jdToDate(span.start + Math.min(lunarDay, span.length) - 1);
}

export const LUNAR_MONTH_NAMES = ['Giêng', 'Hai', 'Ba', 'Tư', 'Năm', 'Sáu', 'Bảy', 'Tám', 'Chín', 'Mười', 'Mười một', 'Chạp'] as const;

// "10/3 âm lịch", "15/8 âm lịch", "1/6 nhuận âm lịch".
export function lunarLabel(d: Pick<LunarDate, 'month' | 'day' | 'leap'>): string {
  return `${d.day}/${d.month}${d.leap ? ' nhuận' : ''} âm lịch`;
}
