import { Body, Controller, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { DocumentsService } from '../documents/documents.service.js';
import { AgentService } from './agent.service.js';
import { chatSchema, type ChatInput } from './dto/chat.dto.js';

@Controller('agent')
export class AgentController {
  constructor(
    private readonly agent: AgentService,
    private readonly documents: DocumentsService,
  ) {}

  // Mỗi lượt chat tốn tiền (gọi mô hình) nên giới hạn chặt: 10 lượt/phút/tài khoản.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('chat')
  async chat(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(chatSchema)) body: ChatInput,
  ) {
    // Tài liệu phải là của chính người gửi (kho riêng tư, còn hạn giữ); id lạ hoặc của người khác → 404.
    const documents = body.documentIds?.length ? await this.documents.forChat(user, body.documentIds) : undefined;
    return this.agent.chat({ user, channel: 'web', documents }, body.message);
  }
}
