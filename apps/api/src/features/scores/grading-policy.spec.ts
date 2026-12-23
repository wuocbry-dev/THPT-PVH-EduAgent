import { DEFAULT_RANKING_RULES, DEFAULT_SCORE_FORMULA } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { rankingRulesSchema } from '../term-results/ranking-rules.js';
import { isDefaultFormula, isDefaultRanking, policyColumns, policyExtras, rulesOfPolicy, type GradingRules } from './grading-policy.js';

type Columns = Parameters<typeof rulesOfPolicy>[0];
const read = (rules: GradingRules, extras: string | null = JSON.stringify(policyExtras(rules))) => rulesOfPolicy(policyColumns(rules) as unknown as Columns, extras);

describe('quy chế đánh giá: cột của grading_policies + tham số thêm', () => {
  it('quy chế mặc định không cần tham số thêm', () => {
    const rules = read({ ranking: DEFAULT_RANKING_RULES, formula: DEFAULT_SCORE_FORMULA }, null);
    expect(isDefaultFormula(rules.formula) && isDefaultRanking(rules.ranking)).toBe(true);
  });

  it('quy chế đã chỉnh đọc lại đúng mọi tham số, kể cả tham số không có cột riêng', () => {
    const l = DEFAULT_RANKING_RULES.learning;
    const custom: GradingRules = {
      formula: { ...DEFAULT_SCORE_FORMULA, weights: { THUONG_XUYEN: 1, GIUA_KY: 1, CUOI_KY: 2 }, yearWeights: [1, 1], decimals: 2, regularMin: [], regularMinOther: 3 },
      ranking: {
        ...DEFAULT_RANKING_RULES,
        comment: { regularCount: 3, requireAllPass: false },
        learning: { TOT: { ...l.TOT, atLeastCount: 5, atLeastMin: 9.25 }, KHA: { ...l.KHA, atLeastCount: 4 }, DAT: { ...l.DAT, maxCommentFail: 2, atLeastMin: 4.5 } },
        maxAbsences: 40,
        retestBelow: 4,
        excellent: { count: 5, min: 9.5 },
      },
    };
    expect(read(custom)).toEqual(custom);
  });

  it('tham số thêm hỏng thì dùng mặc định, giữ các cột', () => {
    const rules: GradingRules = { ranking: DEFAULT_RANKING_RULES, formula: { ...DEFAULT_SCORE_FORMULA, weights: { THUONG_XUYEN: 1, GIUA_KY: 3, CUOI_KY: 3 } } };
    expect(read(rules, '{hỏng')).toEqual(rules);
  });

  it('ngưỡng trái ràng buộc của bảng bị từ chối trước khi ghi', () => {
    const l = DEFAULT_RANKING_RULES.learning;
    const bad = (learning: Partial<typeof l>) => rankingRulesSchema.safeParse({ ...DEFAULT_RANKING_RULES, learning: { ...l, ...learning } }).success;
    expect(bad({})).toBe(true);
    expect(bad({ TOT: { ...l.TOT, minEvery: 9 } })).toBe(false);
    expect(bad({ DAT: { ...l.DAT, minEvery: 5.5 } })).toBe(false);
  });
});
