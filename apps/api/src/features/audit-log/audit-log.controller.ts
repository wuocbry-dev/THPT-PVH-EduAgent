import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogExportService } from './audit-log-export.service.js';
import { AuditLogReader } from './audit-log-reader.service.js';
import {
  exportAuditLogsSchema,
  listAuditLogsQuerySchema,
  type ExportAuditLogsInput,
  type ListAuditLogsQuery,
} from './dto/audit-logs.dto.js';

@Controller('audit-logs')
export class AuditLogController {
  constructor(
    private readonly reader: AuditLogReader,
    private readonly exporter: AuditLogExportService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listAuditLogsQuerySchema))
    query: ListAuditLogsQuery,
  ) {
    return this.reader.list(user, query);
  }

  @Get('filters')
  filters(@CurrentUser() user: AuthUser) {
    return this.reader.filters(user);
  }

  // Bước 37: xuất CSV theo khoảng thời gian (setting:manage + nhập lại mật khẩu). POST vì body có mật khẩu.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('export')
  @HttpCode(200)
  async export(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(exportAuditLogsSchema)) body: ExportAuditLogsInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const csv = await this.exporter.export(user, body, req.ip);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="nhat-ky-hoat-dong.csv"',
      'Cache-Control': 'no-store',
    });
    return csv;
  }
}
