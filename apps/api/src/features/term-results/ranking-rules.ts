import { DEFAULT_RANKING_RULES, RESULT_LEVELS, type RankingRules } from '@pvh/shared';
import { z } from 'zod';

const mark = z.number().min(0, 'Ngưỡng điểm từ 0 đến 10').max(10, 'Ngưỡng điểm từ 0 đến 10');
const count = z.number().int().min(0).max(20);
const level = z.enum(RESULT_LEVELS);
const levelRule = z.object({ maxCommentFail: count, minEvery: mark, atLeastCount: count, atLeastMin: mark });
const conductRow = z.object({ TOT: level, KHA: level, DAT: level, CHUA_DAT: level });

// Quy tắc xếp loại và tổng kết (grading_policies, bước 34). Mặc định theo Thông tư 22/2021.
export const rankingRulesSchema = z
  .object({
    comment: z.object({ regularCount: z.number().int().min(0).max(10), requireAllPass: z.boolean() }),
    learning: z.object({ TOT: levelRule, KHA: levelRule, DAT: levelRule }),
    conductYear: z.object({ TOT: conductRow, KHA: conductRow, DAT: conductRow, CHUA_DAT: conductRow }),
    maxAbsences: z.number().int().min(0).max(365),
    retestBelow: mark,
    excellent: z.object({ count, min: mark }),
  })
  // Cùng ràng buộc với bảng grading_policies.
  .refine((r) => [r.learning.TOT, r.learning.KHA].every((l) => l.minEvery <= l.atLeastMin), 'Mốc "mọi môn" không được cao hơn mốc "điểm cao" của cùng mức')
  .refine((r) => r.learning.DAT.minEvery <= r.learning.KHA.minEvery, 'Mốc "mọi môn" của mức Đạt không được cao hơn của mức Khá') satisfies z.ZodType<RankingRules>;
export type RankingRulesInput = z.infer<typeof rankingRulesSchema>;

// Giá trị lưu hỏng (sửa tay CSDL…) thì dùng mặc định thay vì làm hỏng mọi trang tổng kết.
export function parseRankingRules(value: unknown): RankingRules {
  const parsed = rankingRulesSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_RANKING_RULES;
}
