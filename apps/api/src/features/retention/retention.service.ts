import { Injectable, Logger } from '@nestjs/common';
import { SETTING_META, type RetentionPurgeResult } from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { cutoffOf, PURGE_BATCH, PURGE_MAX_BATCHES, PURGE_SPECS, sensitiveLikePatterns, type PurgeKind } from './retention-rules.js';

// Bước 37 – job hằng đêm xoá dữ liệu cũ theo cấu hình `retention.*`. Xoá theo lô PURGE_BATCH dòng (mỗi câu lệnh ngắn, không
// khoá bảng lâu), mỗi loại tối đa PURGE_MAX_BATCHES lô mỗi đêm. Chỉ có các câu lệnh cố định dưới đây, mỗi câu cho đúng một
// bảng trong PURGE_SPECS; không bao giờ xoá điểm, lịch sử điểm, tổng kết, xếp lớp, chuyển lớp (PROTECTED_TABLES, có unit
// test). Ghi số dòng đã xoá vào audit `retention.purge`.
@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditLogService,
  ) {}

  async run(now = new Date()): Promise<RetentionPurgeResult> {
    const deleted: Record<string, number> = {};
    const failed: PurgeKind[] = [];
    for (const spec of PURGE_SPECS) {
      const fallback = spec.setting ? Number(SETTING_META[spec.setting].defaultValue) : (spec.fixedDays ?? 30);
      const days = spec.setting ? Number(await this.settings.effective(spec.setting)) : fallback;
      const cutoff = cutoffOf(now, days, fallback);
      let count = 0;
      try {
        for (let i = 0; i < PURGE_MAX_BATCHES; i++) {
          const n = await this.purgeBatch(spec.kind, cutoff);
          count += n;
          if (n < PURGE_BATCH) break;
        }
      } catch (err) {
        // Một loại lỗi không chặn các loại còn lại; đêm sau làm tiếp.
        this.logger.error(`Không dọn được ${spec.label}: ${describeError(err)}`);
        failed.push(spec.kind);
      }
      deleted[spec.kind] = count;
    }
    const total = Object.values(deleted).reduce((s, n) => s + n, 0);
    await this.audit.record({
      userId: null,
      channel: 'scheduler',
      action: 'retention.purge',
      params: { ...deleted, total },
      ok: true,
    });
    return { deleted, total, failed };
  }

  // Một lô của một loại. Mỗi nhánh là một câu lệnh cố định (tham số chỉ là mốc thời gian, kích thước lô, mẫu tiền tố).
  private purgeBatch(kind: PurgeKind, cutoff: Date): Promise<number> {
    const limit = PURGE_BATCH;
    const sensitive = sensitiveLikePatterns();
    switch (kind) {
      case 'audit_logs':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "audit_logs" WHERE "id" IN (
            SELECT "id" FROM "audit_logs"
            WHERE "created_at" < ${cutoff} AND NOT ("action" LIKE ANY (${sensitive}::text[]))
            LIMIT ${limit})`);
      case 'audit_logs_sensitive':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "audit_logs" WHERE "id" IN (
            SELECT "id" FROM "audit_logs"
            WHERE "created_at" < ${cutoff} AND "action" LIKE ANY (${sensitive}::text[])
            LIMIT ${limit})`);
      case 'notifications':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "notifications" WHERE "id" IN (
            SELECT "id" FROM "notifications" WHERE "read_at" IS NOT NULL AND "read_at" < ${cutoff} LIMIT ${limit})`);
      case 'announcement_reads':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "announcement_reads" r USING (
            SELECT r2."announcement_id", r2."user_id" FROM "announcement_reads" r2
            JOIN "announcements" a ON a."id" = r2."announcement_id"
            WHERE a."expires_at" IS NOT NULL AND a."expires_at" < ${cutoff}
            LIMIT ${limit}) x
          WHERE r."announcement_id" = x."announcement_id" AND r."user_id" = x."user_id"`);
      case 'library_views':
        // Tổng lượt đọc của tài liệu cộng từ bảng này nên không xoá hẳn: các ngày cũ của một tài liệu được dồn vào ngày cũ gần nhất.
        return this.prisma.$executeRaw(Prisma.sql`
          WITH ranked AS (
            SELECT "item_id", "view_date", "view_count", row_number() OVER (PARTITION BY "item_id" ORDER BY "view_date" DESC) AS rn
            FROM "library_views" WHERE "view_date" < ${cutoff}::date
          ), gone AS (
            SELECT "item_id", "view_date", "view_count" FROM ranked WHERE rn > 1 LIMIT ${limit}
          ), kept AS (
            UPDATE "library_views" v SET "view_count" = v."view_count" + s.total
            FROM (SELECT "item_id", sum("view_count")::int AS total FROM gone GROUP BY 1) s
            JOIN ranked r ON r."item_id" = s."item_id" AND r.rn = 1
            WHERE v."item_id" = r."item_id" AND v."view_date" = r."view_date"
          )
          DELETE FROM "library_views" v USING gone g WHERE v."item_id" = g."item_id" AND v."view_date" = g."view_date"`);
      case 'quiz_attempts':
        // Chỉ bài đã ẩn (ARCHIVED); câu trả lời (quiz_answers) xoá dây chuyền. Không đụng bảng điểm học tập.
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "quiz_attempts" WHERE "id" IN (
            SELECT qa."id" FROM "quiz_attempts" qa JOIN "quizzes" q ON q."id" = qa."quiz_id"
            WHERE q."status" = 'ARCHIVED' AND qa."started_at" < ${cutoff} LIMIT ${limit})`);
      case 'agent_actions':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "agent_actions" WHERE "id" IN (
            SELECT "id" FROM "agent_actions" WHERE "created_at" < ${cutoff} AND "status" <> 'PENDING' LIMIT ${limit})`);
      case 'email_deliveries':
        // Thư còn chờ/đang gửi không bao giờ bị xoá ở đây (job gửi tự chuyển SKIPPED khi quá hạn).
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "email_deliveries" WHERE "id" IN (
            SELECT "id" FROM "email_deliveries" WHERE "created_at" < ${cutoff} AND "status" NOT IN ('QUEUED', 'SENDING') LIMIT ${limit})`);
      case 'event_reminders':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "event_reminders" WHERE ("event_id", "user_id", "offset_minutes", "start_at") IN (
            SELECT "event_id", "user_id", "offset_minutes", "start_at" FROM "event_reminders" WHERE "start_at" < ${cutoff} LIMIT ${limit})`);
      case 'email_tokens':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "user_tokens" WHERE "id" IN (
            SELECT "id" FROM "user_tokens"
            WHERE "purpose" = 'EMAIL_VERIFY' AND (("used_at" IS NOT NULL AND "used_at" < ${cutoff}) OR "expires_at" < ${cutoff}) LIMIT ${limit})`);
      case 'library_candidates':
        // Đề xuất chờ duyệt và đã duyệt (gắn với tài liệu) không bao giờ bị xoá ở đây.
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "library_candidates" WHERE "id" IN (
            SELECT "id" FROM "library_candidates"
            WHERE "status" IN ('REJECTED', 'EXPIRED', 'DISCARDED') AND "updated_at" < ${cutoff} LIMIT ${limit})`);
      case 'library_reports':
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "library_reports" WHERE "id" IN (
            SELECT "id" FROM "library_reports" WHERE "item_id" IS NULL AND "created_at" < ${cutoff} LIMIT ${limit})`);
      case 'library_scout_runs':
        // Lượt đang chờ/đang chạy không bao giờ bị xoá ở đây.
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "library_scout_runs" WHERE "id" IN (
            SELECT "id" FROM "library_scout_runs" WHERE "status" IN ('DONE', 'FAILED', 'SKIPPED') AND "created_at" < ${cutoff} LIMIT ${limit})`);
      case 'social_posts':
        // Kênh và ảnh thật xoá theo (ON DELETE CASCADE); ảnh thẻ hết được tham chiếu → job dọn media giải phóng.
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "social_posts" WHERE "id" IN (
            SELECT "id" FROM "social_posts" WHERE "status" IN ('DRAFT', 'CANCELLED', 'SKIPPED', 'FAILED') AND "updated_at" < ${cutoff} LIMIT ${limit})`);
      case 'occasion_suggestions':
        // Bước 55: nháp theo dịp đã dùng/bỏ qua/lỗi; nháp READY giữ (dịp chưa tới hoặc chưa ai dùng).
        return this.prisma.$executeRaw(Prisma.sql`
          DELETE FROM "occasion_suggestions" WHERE "id" IN (
            SELECT "id" FROM "occasion_suggestions" WHERE "status" IN ('USED', 'DISMISSED', 'FAILED') AND "updated_at" < ${cutoff} LIMIT ${limit})`);
    }
  }
}
