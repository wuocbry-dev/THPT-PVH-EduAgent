import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { SocialWriterService } from './social-writer.service.js';

// "Viết giúp bằng AI" (bước 54) – ở module chạy nền vì cần AgentService (AgentModule đã import phần lõi SocialModule).
@Controller('social')
export class SocialRuntimeController {
  constructor(private readonly writer: SocialWriterService) {}

  @Post('posts/ai-text')
  @HttpCode(200)
  aiText(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    return this.writer.write(user, body, req.ip);
  }
}
