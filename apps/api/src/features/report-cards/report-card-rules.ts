import { createHash } from 'node:crypto';
import {
  classifyLearning,
  formatScore,
  SCORE_STATUS_NAMES,
  SCORE_VERDICT_SHORT,
  subjectAverage,
  subjectVerdict,
  type AssessmentType,
  type GradingType,
  type RankingRules,
  type ReportCardCellDto,
  type ReportCardDataDto,
  type ReportCardSubjectDto,
  type ReportPeriodKind,
  type ResultLevel,
  type ScoreFormula,
  type ScoreStatus,
  type ScoreVerdict,
} from '@pvh/shared';

// Hàm thuần của phiếu liên lạc (bước 53), có unit test. Service chỉ đọc dữ liệu rồi gọi các hàm này.

// Một điểm đã công bố của học sinh trong học kỳ (lấy qua studentSubjectFacts: đã bỏ đợt huỷ, điểm đi theo học sinh).
export interface CardFact {
  subjectId: string;
  type: AssessmentType;
  testDate: string; // YYYY-MM-DD
  value: number | null;
  verdict: ScoreVerdict | null;
  status: ScoreStatus;
}

export interface CardSubject {
  id: string;
  name: string;
  gradingType: GradingType;
  periodsPerWeek: number | null;
}

// Dữ liệu GVCN nhập cho đợt giữa kỳ, hoặc kết quả chính thức từ tổng kết đã công bố (đợt cuối kỳ).
export interface CardOfficial {
  absences: { excused: number; unexcused: number } | null;
  conduct: ResultLevel | null;
  learning?: ResultLevel | null; // chỉ đợt cuối kỳ (bản chụp term_results)
  learningReasons?: string[];
  comment: string | null;
  // Đợt cuối kỳ: ĐTB/kết quả môn chính thức từ bản chụp (theo subjectId).
  subjects?: Map<string, { average: number | null; verdict: ScoreVerdict | null }>;
}

export interface BuildCardInput {
  header: ReportCardDataDto['header'];
  period: { id: string; name: string; kind: ReportPeriodKind; fromDate: string; toDate: string };
  schoolYearName: string;
  semesterName: string;
  student: { id: string; code: string; fullName: string };
  className: string;
  homeroomName: string | null;
  subjects: CardSubject[];
  facts: CardFact[];
  formula: ScoreFormula;
  rules: RankingRules;
  official: CardOfficial;
}

const cell = (f: CardFact): ReportCardCellDto => ({
  text: f.status === 'GRADED' ? (f.verdict ? SCORE_VERDICT_SHORT[f.verdict] : formatScore(f.value)) : SCORE_STATUS_NAMES[f.status],
  date: f.testDate,
});
const byDate = (a: CardFact, b: CardFact) => a.testDate.localeCompare(b.testDate);

// Kết quả tạm của môn nhận xét giữa kỳ: đã có một lần Chưa đạt → CĐ; có lần Đạt → Đ (tạm); chưa có gì → trống.
function provisionalVerdict(entries: CardFact[]): ScoreVerdict | null {
  const graded = entries.filter((e) => e.status === 'GRADED' && e.verdict);
  if (graded.some((e) => e.verdict === 'FAIL')) return 'FAIL';
  return graded.length > 0 ? 'PASS' : null;
}

// Phiếu của một học sinh trong một đợt:
//   - cột thường xuyên hiện trên phiếu: chỉ điểm có ngày kiểm tra trong [from_date, to_date];
//   - cột giữa kỳ, cuối kỳ và ĐTB: mọi điểm đã công bố của học kỳ có ngày kiểm tra ≤ to_date (đợt 2 không bỏ sót điểm của đợt 1);
//   - giữa kỳ: ĐTB = "TB tạm" bằng đúng subjectAverage (bỏ thành phần chưa có), KQHT tạm = classifyLearning trên các TB tạm;
//   - cuối kỳ: ĐTB, KQHT, KQRL, nghỉ lấy từ tổng kết chính thức.
export function buildReportCard(input: BuildCardInput): ReportCardDataDto {
  const mid = input.period.kind === 'MID';
  const upTo = input.facts.filter((f) => f.testDate <= input.period.toDate);
  const subjects: ReportCardSubjectDto[] = input.subjects.map((s) => {
    const mine = upTo.filter((f) => f.subjectId === s.id).sort(byDate);
    const exempt = mine.length > 0 && mine.every((f) => f.status === 'EXEMPT');
    const tx = mine.filter((f) => f.type === 'THUONG_XUYEN' && f.testDate >= input.period.fromDate).map(cell);
    const gk = mine.filter((f) => f.type === 'GIUA_KY').map(cell);
    const ck = mine.filter((f) => f.type === 'CUOI_KY').map(cell);
    const official = !mid ? input.official.subjects?.get(s.id) : undefined;
    if (s.gradingType === 'SCORE') {
      const avg = subjectAverage(mine, s.periodsPerWeek, input.formula);
      return {
        subjectId: s.id,
        name: s.name,
        gradingType: s.gradingType,
        tx,
        gk,
        ck,
        average: official ? official.average : avg.value,
        verdict: null,
        provisional: mid ? avg.value !== null : avg.provisional && !official,
        missing: avg.missing,
        exempt,
      };
    }
    const v = subjectVerdict(mine, input.rules);
    return {
      subjectId: s.id,
      name: s.name,
      gradingType: s.gradingType,
      tx,
      gk,
      ck,
      average: null,
      verdict: official ? official.verdict : mid ? provisionalVerdict(mine) : v.value,
      provisional: mid ? mine.length > 0 : v.provisional && !official,
      missing: v.missing,
      exempt,
    };
  });

  let learning: ResultLevel | null;
  let learningReasons: string[];
  if (mid) {
    // KQHT tạm: coi TB tạm như ĐTB (không đánh dấu thiếu thành phần), môn chưa có điểm nào thì không xếp được.
    const result = classifyLearning(
      subjects.map((s) => ({
        name: s.name,
        gradingType: s.gradingType,
        average: s.average,
        verdict: s.verdict,
        provisional: false,
        missing: s.gradingType === 'SCORE' ? (s.average === null ? ['chưa có điểm đã công bố'] : []) : s.verdict === null ? ['chưa có đánh giá đã công bố'] : [],
        exempt: s.exempt,
      })),
      input.rules,
    );
    learning = result.level;
    learningReasons = result.reasons;
  } else {
    learning = input.official.learning ?? null;
    learningReasons = input.official.learningReasons ?? [];
  }

  return {
    header: input.header,
    period: input.period,
    schoolYearName: input.schoolYearName,
    semesterName: input.semesterName,
    student: input.student,
    className: input.className,
    homeroomName: input.homeroomName,
    subjects,
    absences: input.official.absences,
    conduct: input.official.conduct,
    learning,
    learningReasons,
    comment: input.official.comment,
    provisional: mid,
    formula: input.formula,
    rules: input.rules,
  };
}

// JSON ổn định (sắp khoá) để băm.
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, stable((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

// Băm NỘI DUNG phiếu (điểm, ĐTB, nghỉ, rèn luyện, nhận xét, quy tắc) để biết "có thay đổi sau khi gửi". Đầu phiếu (tên trường,
// dòng cơ quan chủ quản, quốc hiệu) không đưa vào băm: sửa cấu hình đầu phiếu không làm cả trường hiện "có thay đổi".
export function cardHash(data: ReportCardDataDto): string {
  const { header: _header, ...content } = data;
  return createHash('sha256').update(JSON.stringify(stable(content))).digest('hex');
}

// Nhận xét của GVCN, ý kiến của cha mẹ: chữ thường, bỏ thẻ HTML và ký tự điều khiển, gộp khoảng trắng; rỗng → null.
export function cleanPlainText(text: string | null | undefined, max: number): string | null {
  if (!text) return null;
  const cleaned = text
    .normalize('NFC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  return cleaned || null;
}
