// Phiếu liên lạc theo đợt (bước 53). Đợt do BGH tạo; GVCN nhập (giữa kỳ), gửi bản chụp cho từng em; cha mẹ xem bằng tài khoản
// của con và bấm "Xác nhận đã xem". Không tài khoản phụ huynh, không email/Telegram/AI; thông báo chỉ kênh web, không kèm điểm.
import type { GradingType } from './academic.js';
import type { RankingRules, ResultLevel } from './ranking.js';
import type { ViewableYearDto } from './rollover.js';
import type { ScoreFormula, ScoreVerdict } from './scores.js';

export const REPORT_PERIOD_KINDS = ['MID', 'TERM'] as const;
export type ReportPeriodKind = (typeof REPORT_PERIOD_KINDS)[number];
export const REPORT_PERIOD_KIND_NAMES: Record<ReportPeriodKind, string> = { MID: 'Giữa kỳ', TERM: 'Cuối kỳ' };

export const REPORT_RELATIONS = ['FATHER', 'MOTHER', 'GUARDIAN', 'STUDENT'] as const;
export type ReportRelation = (typeof REPORT_RELATIONS)[number];
export const REPORT_RELATION_NAMES: Record<ReportRelation, string> = { FATHER: 'Cha', MOTHER: 'Mẹ', GUARDIAN: 'Người giám hộ', STUDENT: 'Học sinh' };

export const REPORT_PERIOD_NAME_MAX = 60;
export const REPORT_NOTE_MAX = 500;
export const REPORT_COMMENT_MAX = 500;
export const REPORT_ACK_COMMENT_MAX = 300;
export const REPORT_AUTHORITY_LINE_MAX = 80;
export const REPORT_ABSENCE_MAX = 200;
export const REPORT_SENDS_PER_HOUR = 20;
export const REPORT_ACKS_PER_HOUR = 10;

export const REPORT_PROVISIONAL_NOTE =
  'Đợt giữa kỳ: ĐTB môn là "TB tạm" tính theo đúng công thức điểm trung bình từ các điểm đã công bố tới cuối đợt (bỏ thành phần chưa có); KQHT, KQRL là tạm tính, chưa phải kết quả học kỳ.';
// Hệ thống không kiểm được người bấm xác nhận có thật là cha mẹ hay không: luôn ghi rõ nguồn.
export const REPORT_ACK_SOURCE = 'xác nhận từ tài khoản của em';
export const REPORT_PRINT_HINT = 'Bản in: khổ A4 dọc, mỗi em một trang. Trên điện thoại có thể chọn "Lưu dưới dạng PDF".';

// ── Đợt báo điểm ──

export interface ReportPeriodDto {
  id: string;
  schoolYearId: string;
  schoolYearName: string;
  semesterId: string;
  semesterName: string;
  name: string;
  kind: ReportPeriodKind;
  fromDate: string; // YYYY-MM-DD
  toDate: string;
  sendDeadline: string | null; // ISO
  note: string | null;
  cardsSent: number; // số em đã có phiếu (để biết còn xoá được không)
}

export interface ReportPeriodListDto {
  periods: ReportPeriodDto[];
  canManage: boolean;
  semesters: { id: string; name: string; startDate: string; endDate: string }[]; // học kỳ của năm đang xem
  currentSemesterId: string | null;
  homeroomClasses: { id: string; name: string }[]; // GVCN: lớp chủ nhiệm năm đó
  yearClosed: boolean;
}

// ── Nội dung một phiếu (bản chụp) ──

export interface ReportCardCellDto {
  text: string; // "7,5" | "Đ" | "CĐ" | "Vắng (có lý do)" | "Miễn"
  date: string | null; // YYYY-MM-DD ngày kiểm tra
}

export interface ReportCardSubjectDto {
  subjectId: string;
  name: string;
  gradingType: GradingType;
  tx: ReportCardCellDto[]; // chỉ điểm có ngày kiểm tra trong khoảng của đợt
  gk: ReportCardCellDto[];
  ck: ReportCardCellDto[];
  average: number | null; // ĐTB môn (giữa kỳ: TB tạm)
  verdict: ScoreVerdict | null; // môn nhận xét: Đ/CĐ (giữa kỳ: tạm)
  provisional: boolean;
  missing: string[];
  exempt: boolean;
}

export interface ReportCardDataDto {
  // Đầu phiếu: lưu trong bản chụp nhưng KHÔNG đưa vào băm (sửa cấu hình đầu phiếu không làm cả trường "có thay đổi").
  header: { schoolName: string; authorityLine: string; showMotto: boolean };
  period: { id: string; name: string; kind: ReportPeriodKind; fromDate: string; toDate: string };
  schoolYearName: string;
  semesterName: string;
  student: { id: string; code: string; fullName: string };
  className: string;
  homeroomName: string | null;
  subjects: ReportCardSubjectDto[];
  absences: { excused: number; unexcused: number } | null;
  conduct: ResultLevel | null;
  learning: ResultLevel | null;
  learningReasons: string[];
  comment: string | null; // nề nếp (nhận xét của GVCN)
  provisional: boolean; // đợt giữa kỳ
  formula: ScoreFormula;
  rules: RankingRules;
}

export interface ReportAckDto {
  relation: ReportRelation;
  comment: string | null;
  ackedAt: string;
  version: number;
  current: boolean; // xác nhận cho phiên bản hiện hành
  sentence: string; // ackSentence
}

export interface ReportCardDto {
  periodId: string;
  studentId: string;
  version: number;
  sentAt: string;
  data: ReportCardDataDto;
  ack: ReportAckDto | null; // xác nhận của chính phiên bản này
}

// ── Trang GVCN (BGH xem, chỉ đọc) ──

export interface ReportEntryDto {
  absencesExcused: number;
  absencesUnexcused: number;
  conductLevel: ResultLevel | null;
  comment: string | null;
}

export interface ReportClassStudentDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  entry: ReportEntryDto | null;
  sent: { version: number; sentAt: string } | null;
  changed: boolean; // phiếu tính lúc này khác bản đã gửi
  ack: ReportAckDto | null; // xác nhận gần nhất (có thể của phiên bản cũ)
  preview: ReportCardDataDto; // phiếu tính ngay lúc này
}

export interface ReportClassDto {
  period: ReportPeriodDto;
  classId: string;
  className: string;
  view: 'HOMEROOM' | 'PRINCIPAL';
  canEdit: boolean; // GVCN, năm còn mở; đợt cuối kỳ không có ô nhập
  canSend: boolean;
  blockedReason: string | null; // vd. đợt cuối kỳ khi tổng kết chưa công bố
  readOnlyReason: string | null;
  homeroomProblemText: string | null; // lớp chưa có chủ nhiệm hoạt động (bước 52)
  unpublishedSubjects: string[]; // môn còn đợt giữa kỳ/cuối kỳ trong khoảng ngày chưa công bố (chỉ tên)
  regularGaps: string[]; // "Toán: còn thiếu 1 cột thường xuyên"
  students: ReportClassStudentDto[];
}

export interface ReportEntryInput {
  studentId: string;
  absencesExcused: number;
  absencesUnexcused: number;
  conductLevel: ResultLevel | null;
  comment?: string | null;
}

export interface ReportSendResultDto {
  created: number; // em gửi lần đầu
  updated: number; // em gửi lại (phiên bản mới)
  unchanged: number;
}

export interface ReportProgressDto {
  period: ReportPeriodDto;
  classes: {
    classId: string;
    className: string;
    gradeLevel: number;
    students: number;
    sent: number;
    acked: number; // đã xác nhận phiên bản hiện hành
    regularGaps: number; // số lớp–môn còn thiếu cột thường xuyên
    homeroomProblemText: string | null;
  }[];
}

// ── Học sinh ──

export interface MyReportCardsDto {
  years: ViewableYearDto[];
  schoolYearId: string | null;
  items: { periodId: string; name: string; kind: ReportPeriodKind; semesterName: string; fromDate: string; toDate: string; version: number; sentAt: string; acked: boolean }[];
}

export interface MyReportCardDto extends ReportCardDto {
  previousAck: ReportAckDto | null; // đã xác nhận phiên bản cũ → "Phiếu đã cập nhật, mời xem và xác nhận lại"
}

// ── Câu xác nhận (hàm thuần) ──

const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const RELATION_WORDS: Record<ReportRelation, string> = { FATHER: 'CHA', MOTHER: 'MẸ', GUARDIAN: 'NGƯỜI GIÁM HỘ', STUDENT: 'HỌC SINH' };
const two = (n: number) => String(n).padStart(2, '0');

// "Thứ Bảy 19:34 28-11-2026, Tôi là MẸ của học sinh Nguyễn Văn A lớp 10A1 đã xem phiếu liên lạc Đợt 1. Cảm ơn GVCN lớp 10A1."
// Giờ theo Việt Nam (UTC+7, không đổi giờ mùa hè).
export function ackSentence(input: { ackedAt: string | Date; relation: ReportRelation; studentName: string; className: string; periodName: string }): string {
  const vn = new Date(new Date(input.ackedAt).getTime() + 7 * 3600_000);
  const when = `${WEEKDAYS[vn.getUTCDay()]} ${two(vn.getUTCHours())}:${two(vn.getUTCMinutes())} ${two(vn.getUTCDate())}-${two(vn.getUTCMonth() + 1)}-${vn.getUTCFullYear()}`;
  const who =
    input.relation === 'STUDENT'
      ? `Tôi là HỌC SINH ${input.studentName} lớp ${input.className}`
      : `Tôi là ${RELATION_WORDS[input.relation]} của học sinh ${input.studentName} lớp ${input.className}`;
  return `${when}, ${who} đã xem phiếu liên lạc ${input.periodName}. Cảm ơn GVCN lớp ${input.className}.`;
}

// Dòng GVCN thấy: "Mẹ, 19:34 28/11/2026 (xác nhận từ tài khoản của em)".
export function ackLabel(ack: Pick<ReportAckDto, 'relation' | 'ackedAt'>): string {
  const vn = new Date(new Date(ack.ackedAt).getTime() + 7 * 3600_000);
  const when = `${two(vn.getUTCHours())}:${two(vn.getUTCMinutes())} ${two(vn.getUTCDate())}/${two(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}`;
  return `${REPORT_RELATION_NAMES[ack.relation]}, ${when} (${REPORT_ACK_SOURCE})`;
}
