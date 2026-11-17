import { AGENT_RUN_SOURCES } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { AgentRunError, INTERACTIVE_SOURCES, isBudgetStop, isTurnsStop, runnerLabel, runSettings } from './agent-run-settings.js';

// Bước 46 – model/ngân sách/effort riêng chỉ cho nguồn chạy nền; nhãn log theo nguồn; lỗi lượt mang chi phí thật.

const DEFAULTS = { model: 'claude-opus-5-5', maxBudgetUsd: 0.5 };
const OVERRIDES = { model: 'claude-sonnet-5-5', maxBudgetUsd: 1, effort: 'medium' as const };

describe('runSettings', () => {
  it('nguồn có người chờ (chat, study, public, quiz_draft) không đổi được model/ngân sách/effort', () => {
    for (const source of ['chat', 'study', 'public', 'quiz_draft'] as const) {
      expect(runSettings(source, OVERRIDES, DEFAULTS), source).toEqual({ model: 'claude-opus-5-5', maxBudgetUsd: 0.5, effort: undefined });
    }
  });

  it('trợ lý thư viện và các nguồn chạy nền dùng giá trị riêng', () => {
    expect(runSettings('library_scout', OVERRIDES, DEFAULTS)).toEqual({ model: 'claude-sonnet-5-5', maxBudgetUsd: 1, effort: 'medium' });
    expect(runSettings('brief', { effort: 'low' }, DEFAULTS)).toEqual({ model: 'claude-opus-5-5', maxBudgetUsd: 0.5, effort: 'low' });
  });

  it('trần không hợp lệ (0, âm, NaN) hoặc model trống thì dùng mặc định', () => {
    expect(runSettings('library_scout', { maxBudgetUsd: 0, model: '  ' }, DEFAULTS)).toMatchObject({ model: 'claude-opus-5-5', maxBudgetUsd: 0.5 });
    expect(runSettings('library_scout', { maxBudgetUsd: Number.NaN }, DEFAULTS).maxBudgetUsd).toBe(0.5);
    expect(runSettings('library_scout', { maxBudgetUsd: -1 }, DEFAULTS).maxBudgetUsd).toBe(0.5);
  });

  it('mọi nguồn đều được phân loại (danh sách tương tác là tập con của AGENT_RUN_SOURCES)', () => {
    for (const s of INTERACTIVE_SOURCES) expect(AGENT_RUN_SOURCES).toContain(s);
  });
});

describe('runnerLabel', () => {
  it('tác nhân hệ thống không bao giờ là "khách"', () => {
    expect(runnerLabel('library_scout', '')).toBe('trợ lý thư viện');
    expect(runnerLabel('brief', '12')).toBe('bản tin, user 12');
    expect(runnerLabel('ops', '3')).toBe('chẩn đoán, user 3');
    expect(runnerLabel('routine', '7')).toBe('tác vụ định kỳ, user 7');
  });
  it('người dùng thật', () => {
    expect(runnerLabel('chat', '5')).toBe('user 5');
    expect(runnerLabel('study', '9')).toBe('học sinh 9');
    expect(runnerLabel('public', '')).toBe('khách trên website');
  });
});

describe('AgentRunError', () => {
  it('mang subtype, chi phí, số vòng; vẫn là lỗi 500 tiếng Việt', () => {
    const err = new AgentRunError('error_max_budget_usd', 0.51, 12);
    expect(err).toMatchObject({ subtype: 'error_max_budget_usd', costUsd: 0.51, numTurns: 12 });
    expect(err.getStatus()).toBe(500);
    expect(err.message).toBe('AI Agent không hoàn thành được yêu cầu');
    expect(isBudgetStop(err)).toBe(true);
    expect(isTurnsStop(new AgentRunError('error_max_turns', 0.2, 30))).toBe(true);
    expect(isBudgetStop(new Error('x'))).toBe(false);
  });
});
