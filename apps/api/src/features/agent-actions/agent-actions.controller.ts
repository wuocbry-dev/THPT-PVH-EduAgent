import { Body, Controller, Get, Ip, Param, Post } from '@nestjs/common';
import type { AgentActionDto } from '@pvh/shared';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { confirmActionSchema, type ConfirmActionInput } from './dto/confirm-action.dto.js';
import { AgentActionsService } from './agent-actions.service.js';

// Trang Trợ lý AI (web) xác nhận/huỷ hành động do agent đề xuất; chỉ người tạo mới thao tác được.
@Controller('agent/actions')
export class AgentActionsController {
  constructor(private readonly actions: AgentActionsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<AgentActionDto[]> {
    return this.actions.listPending(user);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post(':id/confirm')
  confirm(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body(new ZodValidationPipe(confirmActionSchema)) body: ConfirmActionInput,
  ): Promise<AgentActionDto> {
    // Bước 39: kế hoạch nhiều bước nhận danh sách bước được chọn lúc bấm "Thực hiện".
    return this.actions.confirm(user, id, 'web', ip, body.selected);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<AgentActionDto> {
    return this.actions.cancel(user, id, 'web');
  }
}
