import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { Response } from 'express';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AssistantStreamService } from '../agent/assistant-stream.service.js';
import { studyAskSchema, type StudyAskInput } from './dto/study.dto.js';
import { StudyService } from './study.service.js';

// Bước 41 – Trợ lý học tập của học sinh. Quyền (chỉ học sinh đang học), công tắc, hạn mức kiểm trong service/bộ gác.
@Controller('study')
export class StudyController {
  constructor(
    private readonly study: StudyService,
    private readonly streams: AssistantStreamService,
  ) {}

  @Get('status')
  status(@CurrentUser() user: AuthUser) {
    return this.study.status(user);
  }

  // Mỗi câu hỏi tốn tiền (gọi mô hình): ngoài hạn mức theo ngày, chặn bấm dồn 10 lượt/phút/tài khoản.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('ask')
  @HttpCode(200)
  ask(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(studyAskSchema)) body: StudyAskInput) {
    return this.study.ask(user, body);
  }

  // Bước 42: trả lời theo luồng (SSE) cho khung chat; kiểm tra (công tắc, đã nghỉ, đang làm trắc nghiệm, hạn mức) trước khi mở.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('ask/stream')
  async askStream(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(studyAskSchema)) body: StudyAskInput, @Res() res: Response): Promise<void> {
    const { prepared, options } = await this.study.prepare(user, body);
    await this.streams.stream(res, prepared, body.message, options, (reply) => this.study.finish(reply), { userId: user.id, feedback: true });
  }
}
