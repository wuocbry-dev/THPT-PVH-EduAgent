import { Body, Controller, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { briefPreferenceSchema, BriefService, type BriefPreferenceInput } from './brief.service.js';
import { RoutineRunnerService } from './routine-runner.service.js';
import { taskDigestPreferenceSchema, TaskDigestService, type TaskDigestPreferenceInput } from './task-digest.service.js';

// Bước 38: bản tin sáng của chính mình và "chạy thử ngay" tác vụ định kỳ (cần nhân sự; học sinh 403).
@Controller('agent')
export class ProactiveController {
  constructor(
    private readonly briefs: BriefService,
    private readonly runner: RoutineRunnerService,
    private readonly digest: TaskDigestService,
  ) {}

  // Bước 39: bản tin việc hằng tuần cho người giao việc (bật/tắt, kênh).
  @Get('task-digest')
  taskDigest(@CurrentUser() user: AuthUser) {
    return this.digest.preference(user);
  }

  @Put('task-digest')
  setTaskDigest(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(taskDigestPreferenceSchema)) body: TaskDigestPreferenceInput,
    @Req() req: Request,
  ) {
    return this.digest.setPreference(user, body, req.ip);
  }

  @Get('brief')
  brief(@CurrentUser() user: AuthUser) {
    return this.briefs.preference(user);
  }

  @Put('brief')
  setBrief(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(briefPreferenceSchema)) body: BriefPreferenceInput, @Req() req: Request) {
    return this.briefs.setPreference(user, body, req.ip);
  }

  @Get('brief/preview')
  preview(@CurrentUser() user: AuthUser) {
    return this.briefs.preview(user);
  }

  @Post('routines/:id/run')
  @HttpCode(200)
  run(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.runner.runNow(user, id);
  }
}
