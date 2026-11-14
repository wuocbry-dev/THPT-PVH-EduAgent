import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { RoutinesService } from './routines.service.js';

const updateRoutineSchema = z.strictObject({ enabled: z.boolean() });

// Tác vụ tự động của chính mình (bước 38). Tạo mới chỉ qua Trợ lý AI + xác nhận; chạy thử ở ProactiveController.
@Controller('agent/routines')
export class RoutinesController {
  constructor(private readonly routines: RoutinesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.routines.list(user);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(updateRoutineSchema)) body: { enabled: boolean }, @Req() req: Request) {
    return this.routines.setEnabled(user, id, body.enabled, req.ip);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    await this.routines.remove(user, id, req.ip);
  }
}
