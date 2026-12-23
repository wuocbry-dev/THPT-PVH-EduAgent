import { SETTING_META } from '@pvh/shared';
import { CASCADED_TABLES, cutoffOf, isSensitiveAudit, PROTECTED_TABLES, PURGE_SPECS, sensitiveLikePatterns } from './retention-rules.js';

describe('lưu giữ dữ liệu (bước 37)', () => {
  it('danh sách bảng được xoá (kể cả bảng con xoá dây chuyền) không chứa bảng nào phải giữ vĩnh viễn', () => {
    const purged = PURGE_SPECS.flatMap((s) => [s.table, ...(CASCADED_TABLES[s.table] ?? [])]);
    for (const table of PROTECTED_TABLES) expect(purged).not.toContain(table);
    // Bảng điểm, tổng kết, xếp lớp luôn nằm trong danh sách giữ.
    for (const table of [
      'scores',
      'score_history',
      'term_results',
      'class_enrollments',
      'class_transfers',
      'post_revisions',
      'announcement_revisions',
      'conduct_ratings',
      'conduct_history',
      'term_result_versions',
      'term_result_subjects',
      'grading_policies',
      'year_rollovers',
      'backups',
    ]) {
      expect(PROTECTED_TABLES).toContain(table);
    }
  });

  it('mỗi loại dữ liệu có khoá cấu hình với giá trị mặc định đúng yêu cầu', () => {
    const defaults = Object.fromEntries(PURGE_SPECS.map((s) => [s.kind, s.setting ? Number(SETTING_META[s.setting].defaultValue) : s.fixedDays]));
    expect(defaults).toEqual({
      audit_logs: 730,
      audit_logs_sensitive: 1825,
      notifications: 365,
      announcement_reads: 180,
      library_views: 365,
      quiz_attempts: 730,
      agent_actions: 180,
      email_deliveries: 180,
      event_reminders: 30,
      email_tokens: 30,
      library_candidates: 180,
      library_reports: 30,
      library_scout_runs: 180,
      social_posts: 180,
      occasion_suggestions: 180,
    });
  });

  it('nhật ký về điểm, phân quyền, tài khoản được giữ lâu hơn', () => {
    for (const a of ['score.save', 'assessment.cancel', 'conduct.save', 'term.finalize', 'role.update_permissions', 'user.lock', 'auth.login']) {
      expect(isSensitiveAudit(a)).toBe(true);
    }
    for (const a of ['post.publish', 'task.create', 'library.view', 'contact.create']) expect(isSensitiveAudit(a)).toBe(false);
    expect(sensitiveLikePatterns()).toContain('score.%');
  });

  it('mốc xoá không bao giờ dưới 30 ngày', () => {
    const now = new Date('2026-11-14T00:00:00Z');
    expect(cutoffOf(now, 365, 730).toISOString()).toBe('2025-11-14T00:00:00.000Z');
    expect(cutoffOf(now, 5, 730).toISOString()).toBe(cutoffOf(now, 730, 730).toISOString());
    expect(cutoffOf(now, Number.NaN, 180).toISOString()).toBe(cutoffOf(now, 180, 180).toISOString());
  });
});
