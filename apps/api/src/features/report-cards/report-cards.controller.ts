import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  ackSchema,
  createPeriodSchema,
  myListQuerySchema,
  periodListQuerySchema,
  saveEntriesSchema,
  sendSchema,
  updatePeriodSchema,
  type AckInput,
  type CreatePeriodInput,
  type MyListQuery,
  type PeriodListQuery,
  type SaveEntriesInput,
  type SendInput,
  type UpdatePeriodInput,
} from './dto/report-cards.dto.js';
import { ReportCardsService } from './report-cards.service.js';

// Phiếu liên lạc (bước 53). Quyền và phạm vi kiểm tra trong service (scoreAccess), trước khi tìm bản ghi.
@Controller()
export class ReportCardsController {
  constructor(private readonly cards: ReportCardsService) {}

  // ── Đợt báo điểm (BGH tạo; BGH và GVCN xem) ──

  @Get('report-periods')
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(periodListQuerySchema)) q: PeriodListQuery) {
    return this.cards.listPeriods(user, q);
  }

  @Post('report-periods')
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(createPeriodSchema)) body: CreatePeriodInput, @Req() req: Request) {
    return this.cards.createPeriod(user, body, req.ip);
  }

  @Patch('report-periods/:id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(updatePeriodSchema)) body: UpdatePeriodInput, @Req() req: Request) {
    return this.cards.updatePeriod(user, id, body, req.ip);
  }

  @Delete('report-periods/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    await this.cards.deletePeriod(user, id, req.ip);
  }

  @Get('report-periods/:id/progress')
  progress(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.cards.progress(user, id);
  }

  // ── Lớp (GVCN nhập/gửi; BGH chỉ xem) ──

  @Get('report-periods/:id/classes/:classId')
  classView(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('classId') classId: string) {
    return this.cards.classView(user, id, classId);
  }

  @Put('report-periods/:id/classes/:classId/entries')
  saveEntries(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('classId') classId: string,
    @Body(new ZodValidationPipe(saveEntriesSchema)) body: SaveEntriesInput,
    @Req() req: Request,
  ) {
    return this.cards.saveEntries(user, id, classId, body, req.ip);
  }

  @Post('report-periods/:id/classes/:classId/send')
  @HttpCode(200)
  send(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('classId') classId: string, @Body(new ZodValidationPipe(sendSchema)) body: SendInput, @Req() req: Request) {
    return this.cards.send(user, id, classId, body, req.ip);
  }

  @Get('report-periods/:id/classes/:classId/cards')
  classCards(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('classId') classId: string) {
    return this.cards.classCards(user, id, classId);
  }

  @Post('report-periods/:id/classes/:classId/remind')
  @HttpCode(200)
  remind(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('classId') classId: string, @Req() req: Request) {
    return this.cards.remind(user, id, classId, req.ip);
  }

  // ── Học sinh / cha mẹ (bằng tài khoản của em) ──

  @Get('report-cards/me')
  myList(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(myListQuerySchema)) q: MyListQuery) {
    return this.cards.myList(user, q);
  }

  @Get('report-cards/me/:periodId')
  myCard(@CurrentUser() user: AuthUser, @Param('periodId') periodId: string) {
    return this.cards.myCard(user, periodId);
  }

  @Post('report-cards/me/:periodId/ack')
  @HttpCode(200)
  ack(@CurrentUser() user: AuthUser, @Param('periodId') periodId: string, @Body(new ZodValidationPipe(ackSchema)) body: AckInput, @Req() req: Request) {
    return this.cards.ack(user, periodId, body, req.ip);
  }
}
