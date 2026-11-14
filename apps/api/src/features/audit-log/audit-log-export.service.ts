import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { AUDIT_EXPORT_MAX_DAYS, AUDIT_EXPORT_MAX_ROWS, AUDIT_EXPORTS_PER_HOUR } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { verifyPassword } from '../auth/password.js';
import { safeCell } from '../roster/excel.js';
import { AuditLogService } from './audit-log.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 5000;
const PASSWORD_FAILURES_MAX = 5;
const PASSWORD_WINDOW_SEC = 15 * 60;

const vnTime = (d: Date) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });

// Một ô CSV: chống chèn công thức (safeCell) rồi bọc ngoặc kép nếu có dấu phẩy, ngoặc kép, xuống dòng.
export function csvCell(value: string): string {
  const safe = safeCell(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// Bước 37 – xuất nhật ký hoạt động theo khoảng thời gian ra CSV, trước khi job lưu giữ xoá nhật ký cũ. Xuất là lấy cả khối dữ
// liệu ra ngoài nên chặt hơn quyền xem: cần setting:manage VÀ nhập lại mật khẩu (như tải bản sao lưu), tối đa 1 năm mỗi lần,
// giới hạn tần suất; ghi audit `audit.export` (khoảng thời gian, số dòng).
@Injectable()
export class AuditLogExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditLogService,
  ) {}

  async export(actor: AuthUser, input: { from: string; to: string; password: string }, ip?: string): Promise<string> {
    assertPermission(actor, 'setting:manage');
    const from = new Date(input.from);
    const to = new Date(input.to);
    if (to.getTime() <= from.getTime()) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
    if (to.getTime() - from.getTime() > AUDIT_EXPORT_MAX_DAYS * DAY_MS) {
      throw new BadRequestException(`Mỗi lần chỉ xuất tối đa ${AUDIT_EXPORT_MAX_DAYS} ngày`);
    }
    await this.confirmPassword(actor, input.password);
    const { count, retryAfterSec } = await this.limits.increment('audit-export', actor.id, 3600);
    if (count > AUDIT_EXPORTS_PER_HOUR) {
      throw new HttpException(`Xuất nhật ký quá nhiều lần, thử lại sau ${Math.ceil(retryAfterSec / 60)} phút`, HttpStatus.TOO_MANY_REQUESTS);
    }

    const where = { createdAt: { gte: from, lt: to } };
    const total = await this.prisma.auditLog.count({ where });
    if (total > AUDIT_EXPORT_MAX_ROWS) {
      throw new BadRequestException(`Khoảng này có ${total} dòng, quá ${AUDIT_EXPORT_MAX_ROWS}: hãy chia nhỏ khoảng thời gian`);
    }
    const lines = [['Thời gian', 'Người thực hiện', 'Kênh', 'Hành động', 'Đối tượng', 'Mã đối tượng', 'IP', 'Kết quả', 'Tham số'].join(',')];
    let cursor: bigint | undefined;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        where: { ...where, id: cursor ? { gt: cursor } : undefined },
        include: { user: { select: { fullName: true } } },
        orderBy: { id: 'asc' },
        take: PAGE,
      });
      for (const r of rows) {
        const payload = (r.payload ?? {}) as { params?: unknown; ok?: boolean };
        lines.push(
          [
            vnTime(r.createdAt),
            r.user?.fullName ?? (r.userId ? `#${r.userId}` : 'Hệ thống'),
            r.channel,
            r.action,
            r.targetType ?? '',
            r.targetId?.toString() ?? '',
            r.ip ?? '',
            payload.ok === false ? 'Lỗi' : 'Thành công',
            payload.params === undefined ? '' : JSON.stringify(payload.params),
          ]
            .map(csvCell)
            .join(','),
        );
      }
      if (rows.length < PAGE) break;
      cursor = rows[rows.length - 1].id;
    }
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'audit.export',
      params: { from: from.toISOString(), to: to.toISOString(), rows: lines.length - 1 },
      ok: true,
      ip,
    });
    // BOM để Excel mở đúng tiếng Việt.
    return `﻿${lines.join('\r\n')}\r\n`;
  }

  private async confirmPassword(actor: AuthUser, password: string): Promise<void> {
    const { count } = await this.limits.peek('audit-export-password', actor.id);
    if (count >= PASSWORD_FAILURES_MAX) {
      throw new HttpException('Nhập sai mật khẩu quá nhiều lần, thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    }
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(actor.id) }, select: { passwordHash: true } });
    if (!(await verifyPassword(password, me.passwordHash))) {
      await this.limits.increment('audit-export-password', actor.id, PASSWORD_WINDOW_SEC);
      throw new BadRequestException('Mật khẩu xác nhận không đúng');
    }
    await this.limits.reset('audit-export-password', actor.id);
  }
}
