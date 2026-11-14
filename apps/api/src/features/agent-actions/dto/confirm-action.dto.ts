import { PLAN_MAX_STEPS_LIMIT } from '@pvh/shared';
import { z } from 'zod';

// Bước 39: các bước được chọn của kế hoạch (bỏ trống = theo lựa chọn đã lưu). Thao tác một việc thì không gửi gì.
export const confirmActionSchema = z
  .object({ selected: z.array(z.number().int().min(1).max(PLAN_MAX_STEPS_LIMIT)).max(PLAN_MAX_STEPS_LIMIT).optional() })
  .optional()
  .transform((v) => v ?? {});
export type ConfirmActionInput = z.infer<typeof confirmActionSchema>;
