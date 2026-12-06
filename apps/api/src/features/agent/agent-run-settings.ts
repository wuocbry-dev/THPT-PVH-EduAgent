import { InternalServerErrorException } from '@nestjs/common';
import type { AgentRunSource } from '@pvh/shared';

// Bước 46 – hàm thuần quanh một lượt gọi Claude (unit test ở agent-run-settings.spec.ts).

export type AgentEffort = 'low' | 'medium' | 'high';

// Nguồn có người đang chờ trả lời (nhân sự, học sinh, khách, giáo viên bấm nháp trắc nghiệm): luôn dùng AGENT_MODEL,
// AGENT_MAX_BUDGET_USD, effort mặc định – tham số ghi đè (dù có truyền) bị bỏ qua.
export const INTERACTIVE_SOURCES: readonly AgentRunSource[] = ['chat', 'study', 'public', 'quiz_draft', 'social_draft'];

export interface RunOverrides {
  model?: string;
  maxBudgetUsd?: number;
  effort?: AgentEffort;
}

export interface RunSettings {
  model: string;
  maxBudgetUsd: number;
  effort: AgentEffort | undefined;
}

// Model, trần mỗi lượt, effort thực tế của lượt: chỉ nguồn chạy nền (trợ lý thư viện, bản tin, chẩn đoán, tác vụ định kỳ…)
// được ghi đè; trần mỗi lượt phải dương mới nhận.
export function runSettings(source: AgentRunSource, overrides: RunOverrides, defaults: { model: string; maxBudgetUsd: number }): RunSettings {
  if (INTERACTIVE_SOURCES.includes(source)) return { model: defaults.model, maxBudgetUsd: defaults.maxBudgetUsd, effort: undefined };
  const budget = overrides.maxBudgetUsd;
  return {
    model: overrides.model?.trim() || defaults.model,
    maxBudgetUsd: typeof budget === 'number' && Number.isFinite(budget) && budget > 0 ? budget : defaults.maxBudgetUsd,
    effort: overrides.effort,
  };
}

// Nhãn người chạy trong log (không in "khách" cho tác nhân hệ thống; không in tên hay email).
const SOURCE_LABELS: Partial<Record<AgentRunSource, string>> = {
  library_scout: 'trợ lý thư viện',
  brief: 'bản tin',
  ops: 'chẩn đoán',
  routine: 'tác vụ định kỳ',
  followup: 'nhắc việc',
};

export function runnerLabel(source: AgentRunSource, userId: string): string {
  const system = SOURCE_LABELS[source];
  if (system) return userId ? `${system}, user ${userId}` : system;
  if (source === 'public') return 'khách trên website';
  if (source === 'study') return `học sinh ${userId}`;
  return userId ? `user ${userId}` : 'khách';
}

// Lượt Claude kết thúc bằng lỗi (`error_max_budget_usd`, `error_max_turns`, `error_during_execution`, lỗi API…). Mang chi phí
// THẬT của lượt (SDK trả `total_cost_usd` cả khi lỗi) để bộ đếm chi phí ngày không đếm thiếu. Lớp HTTP vẫn trả 500 tiếng Việt.
export class AgentRunError extends InternalServerErrorException {
  constructor(
    readonly subtype: string,
    readonly costUsd: number,
    readonly numTurns: number,
  ) {
    super('AI Agent không hoàn thành được yêu cầu');
  }
}

export const isBudgetStop = (err: unknown): err is AgentRunError => err instanceof AgentRunError && err.subtype === 'error_max_budget_usd';
export const isTurnsStop = (err: unknown): err is AgentRunError => err instanceof AgentRunError && err.subtype === 'error_max_turns';
