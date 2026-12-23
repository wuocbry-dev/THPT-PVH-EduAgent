import type { RankingRules, ReportCardCellDto, ReportCardDataDto, ReportCardSubjectDto } from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, className } from '../academic/class-name.js';
import { cardContent, cellOf, inPeriod, scoreCell, statusCell, summarizeLearning, type CardFact } from './report-card-rules.js';

const day = (d: Date) => d.toISOString().slice(0, 10);

const CARD_INCLUDE = {
  period: { include: { semester: { include: { schoolYear: true } } } },
  class: { select: { ...CLASS_NAME_SELECT } },
  student: { select: { fullName: true, studentProfile: { select: { studentCode: true } } } },
  versions: {
    orderBy: { version: 'desc' },
    include: {
      ack: true,
      sender: { select: { fullName: true } },
      subjects: { include: { subject: { select: { name: true, gradingType: true } }, regularScores: { orderBy: { seq: 'asc' } } } },
    },
  },
} satisfies Prisma.ReportCardInclude;
export type SentCard = Prisma.ReportCardGetPayload<{ include: typeof CARD_INCLUDE }>;
export type CardVersion = SentCard['versions'][number];

// Phiếu đã gửi (có ít nhất một phiên bản), phiên bản mới nhất đứng đầu.
export function loadSentCards(prisma: PrismaService, where: Prisma.ReportCardWhereInput): Promise<SentCard[]> {
  return prisma.reportCard.findMany({ where: { ...where, versions: { some: {} } }, include: CARD_INCLUDE });
}

// Chưa nhập gì (0 buổi, chưa xếp rèn luyện, không nhận xét) thì phiếu để trống ô nghỉ thay vì ghi 0.
export function absencesOf(e: { absencesExcused: number; absencesUnexcused: number; conductLevel: string | null; comment: string | null }): ReportCardDataDto['absences'] {
  if (!e.conductLevel && !e.comment && e.absencesExcused === 0 && e.absencesUnexcused === 0) return null;
  return { excused: e.absencesExcused, unexcused: e.absencesUnexcused };
}

export type DatedFact = CardFact & { knownAt: Date };

// Nội dung một phiên bản đã gửi. Con số lấy đúng từ phiên bản; đầu phiếu, tên, lớp, đợt đọc từ bảng gốc. Phiên bản chỉ lưu điểm số,
// nên ô "Vắng"/"Miễn" lấy từ sổ điểm nếu đã có từ trước lúc gửi (`facts`: điểm đã công bố của chính em trong học kỳ).
export function sentCardData(card: SentCard, v: CardVersion, ctx: { header: ReportCardDataDto['header']; rules: RankingRules; facts: DatedFact[] }): ReportCardDataDto {
  const { period } = card;
  const mid = period.kind === 'MID';
  const range = { fromDate: day(period.fromDate), toDate: day(period.toDate) };
  const known = ctx.facts.filter((f) => f.status !== 'GRADED' && f.knownAt <= v.sentAt && inPeriod(f, range));
  const subjects = v.subjects
    .map((s): ReportCardSubjectDto => {
      const { gradingType, name } = s.subject;
      const id = s.subjectId.toString();
      const marks = known.filter((f) => f.subjectId === id);
      const cells = (type: CardFact['type'], graded: ReportCardCellDto[]) => [...graded, ...marks.filter((f) => f.type === type).map(statusCell)];
      const one = (n: Prisma.Decimal | null) => (n === null ? [] : [cellOf(scoreCell(gradingType, Number(n)))]);
      const tx = cells('THUONG_XUYEN', s.regularScores.map((r) => cellOf({ value: r.value === null ? null : Number(r.value), verdict: r.verdict })));
      const gk = cells('GIUA_KY', one(s.midValue));
      const ck = cells('CUOI_KY', one(s.finalValue));
      const average = s.average === null ? null : Number(s.average);
      return {
        subjectId: id,
        name,
        gradingType,
        tx,
        gk,
        ck,
        average,
        verdict: s.verdict,
        provisional: mid && (average !== null || s.verdict !== null),
        missing: [],
        exempt: average === null && s.verdict === null && marks.length > 0 && marks.length === tx.length + gk.length + ck.length && marks.every((f) => f.status === 'EXEMPT'),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  return {
    header: ctx.header,
    period: { id: period.id.toString(), name: period.name, kind: period.kind, ...range },
    schoolYearName: period.semester.schoolYear.name,
    semesterName: semesterName(period.semester),
    student: { id: card.studentId.toString(), code: card.student.studentProfile?.studentCode ?? '', fullName: card.student.fullName },
    className: className(card.class),
    homeroomName: v.sender.fullName,
    subjects,
    absences: absencesOf(v),
    conduct: v.conductLevel,
    learning: v.learningLevel,
    learningReasons: v.learningLevel ? [] : summarizeLearning(subjects, ctx.rules).reasons,
    comment: v.comment,
    provisional: mid,
  };
}

// Các dòng của một phiên bản mới (report_card_versions, _subjects, _regular_scores).
export function versionRows(cardId: bigint, version: number, sentBy: bigint, data: ReportCardDataDto) {
  const c = cardContent(data);
  return {
    version: {
      cardId,
      version,
      learningLevel: c.learning,
      conductLevel: c.conduct,
      absencesExcused: c.absences.excused,
      absencesUnexcused: c.absences.unexcused,
      comment: c.comment,
      sentBy,
    } satisfies Prisma.ReportCardVersionCreateManyInput,
    subjects: c.subjects.map((s) => ({
      cardId,
      version,
      subjectId: BigInt(s.subjectId),
      midValue: s.mid,
      finalValue: s.final,
      average: s.average,
      verdict: s.verdict,
    })) satisfies Prisma.ReportCardSubjectCreateManyInput[],
    regularScores: c.subjects.flatMap((s) =>
      s.regular.map((r, i) => ({ cardId, version, subjectId: BigInt(s.subjectId), seq: i + 1, value: r.value, verdict: r.verdict })),
    ) satisfies Prisma.ReportCardRegularScoreCreateManyInput[],
  };
}
