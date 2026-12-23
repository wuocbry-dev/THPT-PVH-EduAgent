import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_RANKING_RULES, DEFAULT_SCORE_FORMULA, type RankingRules, type ScoreFormula } from '@pvh/shared';
import type { GradingPolicy, Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { parseRankingRules } from '../term-results/ranking-rules.js';
import { vnToday } from '../timetable/timetable-dates.js';
import { parseFormula } from './score-formula.js';

type Db = PrismaService | Prisma.TransactionClient;

// Công thức điểm trung bình và quy tắc xếp loại đi cùng nhau trong một quy chế (bảng grading_policies).
export interface GradingRules {
  ranking: RankingRules;
  formula: ScoreFormula;
}
export interface PolicyRules extends GradingRules {
  policyId: bigint;
}

type PolicyColumns = Pick<
  GradingPolicy,
  'regularWeight' | 'midWeight' | 'finalWeight' | 'goodMin' | 'goodHighMin' | 'fairMin' | 'fairHighMin' | 'highCount' | 'passFloor' | 'commentRegularCount'
>;

export const DEFAULT_POLICY_NAME = 'Thông tư 22/2021/TT-BGDĐT';
const DEFAULT_RULES: GradingRules = { ranking: DEFAULT_RANKING_RULES, formula: DEFAULT_SCORE_FORMULA };

// Các tham số không có cột riêng ở grading_policies (số cột thường xuyên theo số tiết, rèn luyện cả năm, số buổi nghỉ…):
// chỉ lưu khi khác mặc định, ở system_settings theo từng quy chế nên kết quả đã chốt vẫn đọc đúng quy tắc đã dùng.
const extrasKey = (policyId: bigint) => `scores.policy.${policyId}`;

export function policyColumns({ ranking, formula }: GradingRules) {
  return {
    regularWeight: formula.weights.THUONG_XUYEN,
    midWeight: formula.weights.GIUA_KY,
    finalWeight: formula.weights.CUOI_KY,
    goodMin: ranking.learning.TOT.minEvery,
    goodHighMin: ranking.learning.TOT.atLeastMin,
    fairMin: ranking.learning.KHA.minEvery,
    fairHighMin: ranking.learning.KHA.atLeastMin,
    highCount: ranking.learning.TOT.atLeastCount,
    passFloor: ranking.learning.DAT.minEvery,
    commentRegularCount: ranking.comment.regularCount,
  };
}

export function policyExtras({ ranking, formula }: GradingRules) {
  const { TOT, KHA, DAT } = ranking.learning;
  return {
    formula: { regularMin: formula.regularMin, regularMinOther: formula.regularMinOther, yearWeights: formula.yearWeights, decimals: formula.decimals },
    ranking: {
      requireAllPass: ranking.comment.requireAllPass,
      maxCommentFail: { TOT: TOT.maxCommentFail, KHA: KHA.maxCommentFail, DAT: DAT.maxCommentFail },
      atLeastCount: { KHA: KHA.atLeastCount, DAT: DAT.atLeastCount },
      passHighMin: DAT.atLeastMin,
      conductYear: ranking.conductYear,
      maxAbsences: ranking.maxAbsences,
      retestBelow: ranking.retestBelow,
      excellent: ranking.excellent,
    },
  };
}
type PolicyExtras = ReturnType<typeof policyExtras>;
const DEFAULT_EXTRAS = policyExtras(DEFAULT_RULES);

// Ghép cột của quy chế với phần tham số thêm. Phần thêm hỏng (sửa tay CSDL…) thì dùng mặc định, không làm hỏng trang điểm.
export function rulesOfPolicy(p: PolicyColumns, extrasJson: string | null | undefined): GradingRules {
  const x = parseExtras(extrasJson);
  const level = (key: 'TOT' | 'KHA' | 'DAT', minEvery: number, atLeastCount: number, atLeastMin: number) => ({
    maxCommentFail: x.ranking.maxCommentFail?.[key],
    minEvery,
    atLeastCount,
    atLeastMin,
  });
  return {
    formula: parseFormula({ ...x.formula, weights: { THUONG_XUYEN: p.regularWeight, GIUA_KY: p.midWeight, CUOI_KY: p.finalWeight } }),
    ranking: parseRankingRules({
      comment: { regularCount: p.commentRegularCount, requireAllPass: x.ranking.requireAllPass },
      learning: {
        TOT: level('TOT', Number(p.goodMin), p.highCount, Number(p.goodHighMin)),
        KHA: level('KHA', Number(p.fairMin), x.ranking.atLeastCount?.KHA, Number(p.fairHighMin)),
        DAT: level('DAT', Number(p.passFloor), x.ranking.atLeastCount?.DAT, x.ranking.passHighMin),
      },
      conductYear: x.ranking.conductYear,
      maxAbsences: x.ranking.maxAbsences,
      retestBelow: x.ranking.retestBelow,
      excellent: x.ranking.excellent,
    }),
  };
}

function parseExtras(value: string | null | undefined): PolicyExtras {
  if (!value) return DEFAULT_EXTRAS;
  try {
    const raw = JSON.parse(value) as Partial<PolicyExtras> | null;
    return { formula: { ...DEFAULT_EXTRAS.formula, ...raw?.formula }, ranking: { ...DEFAULT_EXTRAS.ranking, ...raw?.ranking } };
  } catch {
    return DEFAULT_EXTRAS;
  }
}

// Quy chế đang áp dụng: ngày hiệu lực gần nhất, cùng ngày thì bản tạo sau cùng.
export async function currentPolicy(prisma: Db): Promise<PolicyRules> {
  const row =
    (await prisma.gradingPolicy.findFirst({ where: { effectiveFrom: { lte: new Date(vnToday()) } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] })) ??
    (await prisma.gradingPolicy.upsert({ where: { name: DEFAULT_POLICY_NAME }, update: {}, create: { name: DEFAULT_POLICY_NAME, effectiveFrom: new Date('2021-09-01') } }));
  const extras = await prisma.systemSetting.findUnique({ where: { key: extrasKey(row.id) }, select: { value: true } });
  return { policyId: row.id, ...rulesOfPolicy(row, extras?.value) };
}

// Quy tắc của các quy chế mà kết quả đã chốt tham chiếu.
export async function rulesOfPolicies(prisma: Db, policyIds: bigint[]): Promise<Map<string, GradingRules>> {
  const ids = [...new Set(policyIds)];
  if (ids.length === 0) return new Map();
  const [rows, extras] = await Promise.all([
    prisma.gradingPolicy.findMany({ where: { id: { in: ids } } }),
    prisma.systemSetting.findMany({ where: { key: { in: ids.map(extrasKey) } }, select: { key: true, value: true } }),
  ]);
  const extrasOf = new Map(extras.map((e) => [e.key, e.value]));
  return new Map(rows.map((r) => [r.id.toString(), rulesOfPolicy(r, extrasOf.get(extrasKey(r.id)))]));
}

// Sửa công thức hoặc ngưỡng = thêm một quy chế mới áp dụng từ hôm nay; quy chế cũ giữ nguyên cho kết quả đã chốt.
export async function savePolicy(prisma: PrismaService, actorId: string, rules: GradingRules): Promise<void> {
  const { policyId: _id, ...current } = await currentPolicy(prisma);
  if (isDeepStrictEqual(current, { ranking: rules.ranking, formula: rules.formula })) return;
  const extras = policyExtras(rules);
  await prisma.$transaction(async (tx) => {
    const row = await tx.gradingPolicy.create({
      data: { ...policyColumns(rules), name: `Điều chỉnh ${new Date().toISOString()}`, effectiveFrom: new Date(vnToday()), createdBy: BigInt(actorId) },
    });
    if (!isDeepStrictEqual(extras, DEFAULT_EXTRAS)) {
      await tx.systemSetting.create({ data: { key: extrasKey(row.id), value: JSON.stringify(extras), updatedBy: BigInt(actorId) } });
    }
  });
}

export const isDefaultFormula = (f: ScoreFormula) => isDeepStrictEqual(f, DEFAULT_SCORE_FORMULA);
export const isDefaultRanking = (r: RankingRules) => isDeepStrictEqual(r, DEFAULT_RANKING_RULES);
