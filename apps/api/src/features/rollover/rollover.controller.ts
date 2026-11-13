import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { rolloverPlaceSchema, rolloverPlanSchema, type RolloverPlace, type RolloverPlan } from './dto/rollover.dto.js';
import { RolloverService } from './rollover.service.js';

// Kết thúc năm học và chuyển sang năm mới (bước 35). Quyền kiểm tra trong service.
@Controller('rollover')
export class RolloverController {
  constructor(private readonly rollover: RolloverService) {}

  @Get('status')
  status(@CurrentUser() user: AuthUser) {
    return this.rollover.status(user);
  }

  @Get('check')
  check(@CurrentUser() user: AuthUser) {
    return this.rollover.check(user);
  }

  @Get('draft')
  draft(@CurrentUser() user: AuthUser) {
    return this.rollover.draft(user);
  }

  @Post('preview')
  @HttpCode(200)
  preview(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(rolloverPlanSchema)) body: RolloverPlan) {
    return this.rollover.preview(user, body);
  }

  @Post()
  run(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(rolloverPlanSchema)) body: RolloverPlan, @Req() req: Request) {
    return this.rollover.run(user, body, req.ip);
  }

  @Post(':id/undo')
  @HttpCode(200)
  undo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.rollover.undo(user, id, req.ip);
  }

  @Get('pending')
  pending(@CurrentUser() user: AuthUser) {
    return this.rollover.pending(user);
  }

  @Post('pending/place')
  @HttpCode(200)
  place(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(rolloverPlaceSchema)) body: RolloverPlace, @Req() req: Request) {
    return this.rollover.place(user, body, req.ip);
  }
}
