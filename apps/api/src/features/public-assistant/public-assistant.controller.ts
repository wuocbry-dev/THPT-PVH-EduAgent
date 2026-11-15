import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AssistantStreamService } from '../agent/assistant-stream.service.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { publicAskSchema, type PublicAskInput } from '../study/dto/study.dto.js';
import { PublicAssistantService } from './public-assistant.service.js';

// Bước 41 – "Hỏi nhà trường" trên website: không cần đăng nhập. Ngoài giới hạn câu/giờ/IP của bộ gác, chặn bấm dồn 5 lượt/phút.
@Controller('public')
export class PublicAssistantController {
  constructor(
    private readonly assistant: PublicAssistantService,
    private readonly streams: AssistantStreamService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('ask')
  @HttpCode(200)
  ask(@Body(new ZodValidationPipe(publicAskSchema)) body: PublicAskInput, @Req() req: Request) {
    return this.assistant.ask(body, req.ip);
  }

  // Bước 42: theo luồng (SSE). Khách: tối đa 3 luồng mỗi IP (giữ chỗ trước khi kiểm tra), không huỷ luồng của người khác.
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('ask/stream')
  async askStream(@Body(new ZodValidationPipe(publicAskSchema)) body: PublicAskInput, @Req() req: Request, @Res() res: Response): Promise<void> {
    const release = this.streams.reserveGuest(req.ip);
    try {
      const { prepared, options } = await this.assistant.prepare(body, req.ip);
      await this.streams.stream(res, prepared, body.message, options, (reply) => this.assistant.finish(reply), { release, feedback: false });
    } finally {
      release();
    }
  }
}
