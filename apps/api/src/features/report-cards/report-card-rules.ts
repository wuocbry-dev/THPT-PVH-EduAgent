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

type CellScore = { value: number | null; verdict: ScoreVerdict | null };

export const cellOf = (s: CellScore, date: string | null = null): ReportCardCellDto => ({ text: s.verdict ? SCORE_VERDICT_SHORT[s.verdict] : formatScore(s.value), date });
export const statusCell = (f: CardFact): ReportCardCellDto => ({ text: SCORE_STATUS_NAMES[f.status], date: f.testDate });
const cell = (f: CardFact): ReportCardCellDto => (f.status === 'GRADED' ? cellOf(f, f.testDate) : statusCell(f));

// Điểm có trên phiếu của đợt: cột thường xuyên trong khoảng ngày; giữa kỳ, cuối kỳ tính tới cuối đợt.
export const inPeriod = (f: CardFact, p: { fromDate: string; toDate: string }): boolean => f.testDate <= p.toDate && (f.type !== 'THUONG_XUYEN' || f.testDate >= p.fromDate);

// Cột giữa kỳ, cuối kỳ của phiên bản là số; môn nhận xét ghi 1 = Đạt, 0 = Chưa đạt.
export const scoreCell = (gradingType: GradingType, n: number): CellScore => (gradingType === 'COMMENT' ? { value: null, verdict: n >= 1 ? 'PASS' : 'FAIL' } : { value: n, verdict: null });
const cellNumber = (s: CellScore): number | null => (s.verdict ? (s.verdict === 'PASS' ? 1 : 0) : s.value);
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
    const tx = mine.filter((f) => f.type === 'THUONG_XUYEN' && inPeriod(f, input.period)).map(cell);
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
    const result = summarizeLearning(subjects, input.rules);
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
  };
}

// KQHT từ kết quả từng môn trên phiếu: coi TB tạm như ĐTB (không đánh dấu thiếu thành phần), môn chưa có điểm nào thì không xếp được.
export function summarizeLearning(subjects: ReportCardSubjectDto[], rules: RankingRules): { level: ResultLevel | null; reasons: string[] } {
  return classifyLearning(
    subjects.map((s) => ({
      name: s.name,
      gradingType: s.gradingType,
      average: s.average,
      verdict: s.verdict,
      provisional: false,
      missing: s.gradingType === 'SCORE' ? (s.average === null ? ['chưa có điểm đã công bố'] : []) : s.verdict === null ? ['chưa có đánh giá đã công bố'] : [],
      exempt: s.exempt,
    })),
    rules,
  );
}

// NỘI DUNG phiếu: đúng những gì một phiên bản lưu, cộng số ô vắng/miễn. Dùng để ghi phiên bản mới và để biết "có thay đổi sau khi gửi";
// đầu phiếu, tên trường, tên đợt không tính nên sửa cấu hình không làm cả trường hiện "có thay đổi".
export function cardContent(data: ReportCardDataDto) {
  return {
    learning: data.learning,
    conduct: data.conduct,
    absences: data.absences ?? { excused: 0, unexcused: 0 },
    comment: data.comment,
    subjects: data.subjects
      .map((s) => {
        const [tx, gk, ck] = [s.tx, s.gk, s.ck].map((list) => list.map((c) => parseCell(c.text)));
        const last = (list: (CellScore | null)[]) => list.filter((x) => x !== null).map(cellNumber).at(-1) ?? null;
        return {
          subjectId: s.subjectId,
          regular: tx!.filter((x) => x !== null),
          mid: last(gk!),
          final: last(ck!),
          average: s.average,
          verdict: s.verdict,
          marks: [s.tx, s.gk, s.ck].map((list) => list.map((c) => c.text).filter((t) => !parseCell(t)).sort((a, b) => a.localeCompare(b)).join(',')),
        };
      })
      .sort((a, b) => a.subjectId.localeCompare(b.subjectId)),
  };
}

// "7,5" → điểm; "Đ"/"CĐ" → kết quả nhận xét; "Vắng…"/"Miễn" → null.
function parseCell(text: string): CellScore | null {
  if (text === SCORE_VERDICT_SHORT.PASS) return { value: null, verdict: 'PASS' };
  if (text === SCORE_VERDICT_SHORT.FAIL) return { value: null, verdict: 'FAIL' };
  return /^\d+(,\d+)?$/.test(text) ? { value: Number(text.replace(',', '.')), verdict: null } : null;
}

// Nhận xét của GVCN, ý kiến của cha mẹ: chữ thường (hàm chung ở common/utils/plain-text.ts).
export { cleanPlainText } from '../../common/utils/plain-text.js';
