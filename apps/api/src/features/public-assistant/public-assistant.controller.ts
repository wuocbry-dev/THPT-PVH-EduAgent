import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { publicAskSchema, type PublicAskInput } from '../study/dto/study.dto.js';
import { PublicAssistantService } from './public-assistant.service.js';

// Bước 41 – "Hỏi nhà trường" trên website: không cần đăng nhập. Ngoài giới hạn câu/giờ/IP của bộ gác, chặn bấm dồn 5 lượt/phút.
@Controller('public')
export class PublicAssistantController {
  constructor(private readonly assistant: PublicAssistantService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('ask')
  @HttpCode(200)
  ask(@Body(new ZodValidationPipe(publicAskSchema)) body: PublicAskInput, @Req() req: Request) {
    return this.assistant.ask(body, req.ip);
  }
}
