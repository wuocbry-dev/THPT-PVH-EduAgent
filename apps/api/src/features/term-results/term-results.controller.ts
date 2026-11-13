import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, StreamableFile } from '@nestjs/common';
import { XLSX_MIME } from '@pvh/shared';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { ConductService } from './conduct.service.js';
import {
  conductQuerySchema,
  finalizeSchema,
  periodQuerySchema,
  publishSchema,
  reopenConductSchema,
  saveConductSchema,
  summaryQuerySchema,
  summerSchema,
  yearQuerySchema,
  type YearQuery,
  type ConductQuery,
  type FinalizeInput,
  type PeriodQuery,
  type PublishInput,
  type ReopenConductInput,
  type SaveConductInput,
  type SummaryQuery,
  type SummerInput,
} from './dto/term-results.dto.js';
import { TermResultsService } from './term-results.service.js';

const xlsx = ({ file, filename }: { file: Buffer; filename: string }) =>
  new StreamableFile(file, { type: XLSX_MIME, disposition: `attachment; filename="${filename}"` });

// Rèn luyện và tổng kết (bước 34). Quyền và phạm vi kiểm tra trong service.
@Controller()
export class TermResultsController {
  constructor(
    private readonly conduct: ConductService,
    private readonly terms: TermResultsService,
  ) {}

  @Get('conduct/classes/:classId')
  conductSheet(@CurrentUser() user: AuthUser, @Param('classId') classId: string, @Query(new ZodValidationPipe(conductQuerySchema)) q: ConductQuery) {
    return this.conduct.sheet(user, classId, q.semesterId);
  }

  @Put('conduct/classes/:classId')
  saveConduct(
    @CurrentUser() user: AuthUser,
    @Param('classId') classId: string,
    @Body(new ZodValidationPipe(saveConductSchema)) body: SaveConductInput,
    @Req() req: Request,
  ) {
    return this.conduct.save(user, classId, body, req.ip);
  }

  @Post('conduct/classes/:classId/reopen')
  @HttpCode(200)
  reopenConduct(
    @CurrentUser() user: AuthUser,
    @Param('classId') classId: string,
    @Body(new ZodValidationPipe(reopenConductSchema)) body: ReopenConductInput,
    @Req() req: Request,
  ) {
    return this.conduct.reopen(user, classId, body, req.ip);
  }

  @Get('term-results/me')
  mine(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(yearQuerySchema)) q: YearQuery) {
    return this.terms.mine(user, q);
  }

  @Get('term-results/summary')
  summary(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(summaryQuerySchema)) q: SummaryQuery) {
    return this.terms.summary(user, q);
  }

  @Get('term-results/summary/export')
  async exportSummary(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(summaryQuerySchema)) q: SummaryQuery, @Req() req: Request) {
    return xlsx(await this.terms.exportSummary(user, q, req.ip));
  }

  @Get('term-results/classes/:classId')
  classResults(@CurrentUser() user: AuthUser, @Param('classId') classId: string, @Query(new ZodValidationPipe(periodQuerySchema)) q: PeriodQuery) {
    return this.terms.classResults(user, classId, q);
  }

  @Get('term-results/classes/:classId/export')
  async exportClass(
    @CurrentUser() user: AuthUser,
    @Param('classId') classId: string,
    @Query(new ZodValidationPipe(periodQuerySchema)) q: PeriodQuery,
    @Req() req: Request,
  ) {
    return xlsx(await this.terms.exportClass(user, classId, q, req.ip));
  }

  @Get('term-results/students/:studentId')
  student(@CurrentUser() user: AuthUser, @Param('studentId') studentId: string, @Query(new ZodValidationPipe(yearQuerySchema)) q: YearQuery) {
    return this.terms.student(user, studentId, q);
  }

  @Put('term-results/students/:studentId/summer')
  saveSummer(
    @CurrentUser() user: AuthUser,
    @Param('studentId') studentId: string,
    @Body(new ZodValidationPipe(summerSchema)) body: SummerInput,
    @Req() req: Request,
  ) {
    return this.terms.saveSummer(user, studentId, body, req.ip);
  }

  @Post('term-results/finalize')
  @HttpCode(200)
  finalize(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(finalizeSchema)) body: FinalizeInput, @Req() req: Request) {
    return this.terms.finalize(user, body, req.ip);
  }

  @Post('term-results/publish')
  @HttpCode(200)
  publish(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(publishSchema)) body: PublishInput, @Req() req: Request) {
    return this.terms.publish(user, body, req.ip);
  }
}
