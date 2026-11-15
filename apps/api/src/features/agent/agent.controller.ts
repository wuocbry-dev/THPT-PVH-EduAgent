import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { STUDY_HISTORY_TURNS, type AgentStatusDto } from '@pvh/shared';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { isStudentOnly } from '../../common/guards/permission.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import { DocumentsService } from '../documents/documents.service.js';
import { AgentFeedbackService } from './agent-feedback.service.js';
import { AgentGuardService } from './agent-guard.service.js';
import type { AgentContext } from './agent-tool.js';
import { AgentService, STUDENT_AGENT_TEXT } from './agent.service.js';
import { AssistantStreamService } from './assistant-stream.service.js';
import { normalizeReplyLinks, sanitizeHistory } from './assist-text.js';
import { chatSchema, feedbackSchema, type ChatInput, type FeedbackInput } from './dto/chat.dto.js';

@Controller('agent')
export class AgentController {
  constructor(
    private readonly agent: AgentService,
    private readonly documents: DocumentsService,
    private readonly guard: AgentGuardService,
    private readonly streams: AssistantStreamService,
    private readonly feedback: AgentFeedbackService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // Mỗi lượt chat tốn tiền (gọi mô hình) nên giới hạn chặt: 10 lượt/phút/tài khoản.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('chat')
  async chat(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(chatSchema)) body: ChatInput,
  ) {
    return this.agent.chat(await this.context(user, body), body.message);
  }

  // Bước 42: cùng lượt như /agent/chat nhưng trả theo luồng (SSE). Mọi kiểm tra chạy TRƯỚC khi mở luồng (mã HTTP như cũ).
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('chat/stream')
  async chatStream(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(chatSchema)) body: ChatInput,
    @Res() res: Response,
  ): Promise<void> {
    const prepared = await this.agent.begin(await this.context(user, body), body.message);
    const origin = this.config.get('WEB_ORIGIN', { infer: true });
    await this.streams.stream(res, prepared, body.message, {}, (reply) => normalizeReplyLinks(reply, origin), { userId: user.id, feedback: true });
  }

  // Bước 42: bong bóng chat của nhân sự – công tắc và số lệnh còn lại hôm nay của CHÍNH người hỏi.
  @Get('status')
  async status(@CurrentUser() user: AuthUser): Promise<AgentStatusDto> {
    if (isStudentOnly(user)) throw new ForbiddenException(STUDENT_AGENT_TEXT);
    return this.guard.staffStatus(user.id);
  }

  // Bước 42: đánh giá 👍/👎 lượt của chính mình (không có nội dung).
  @Post('feedback')
  @HttpCode(200)
  rate(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(feedbackSchema)) body: FeedbackInput) {
    return this.feedback.rate(user, body);
  }

  private async context(user: AuthUser, body: ChatInput): Promise<AgentContext> {
    if (isStudentOnly(user)) throw new ForbiddenException(STUDENT_AGENT_TEXT);
    // Tài liệu phải là của chính người gửi (kho riêng tư, còn hạn giữ); id lạ hoặc của người khác → 404.
    const documents = body.documentIds?.length ? await this.documents.forChat(user, body.documentIds) : undefined;
    return { user, channel: 'web', documents, browserHistory: sanitizeHistory(body.history, STUDY_HISTORY_TURNS), page: body.page };
  }
}
