import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { ContactsService } from './contacts.service.js';
import {
  contactReplySchema,
  createContactSchema,
  listContactsQuerySchema,
  updateContactStatusSchema,
  type ContactReplyInput,
  type CreateContactInput,
  type ListContactsQuery,
  type UpdateContactStatusInput,
} from './dto/contacts.dto.js';

@Controller('contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  // Bước 37: token ký kèm thời điểm mở form (chống gửi tự động quá nhanh). Không lưu gì ở máy chủ.
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('form-token')
  formToken() {
    return this.contacts.formToken();
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post()
  @HttpCode(201)
  async create(
    @Body(new ZodValidationPipe(createContactSchema)) body: CreateContactInput,
    @Req() req: Request,
  ) {
    await this.contacts.create(body, req.ip ?? 'unknown');
    return { message: 'Nhà trường đã nhận được liên hệ của bạn, xin cảm ơn.' };
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listContactsQuerySchema))
    query: ListContactsQuery,
  ) {
    return this.contacts.list(user, query);
  }

  // Bước 37: trả lời qua email hoặc ghi chú cuộc gọi lại.
  @Post(':id/replies')
  reply(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(contactReplySchema)) body: ContactReplyInput,
    @Req() req: Request,
  ) {
    return this.contacts.reply(user, id, body, req.ip);
  }

  @Patch(':id/status')
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateContactStatusSchema))
    body: UpdateContactStatusInput,
    @Req() req: Request,
  ) {
    return this.contacts.updateStatus(user, id, body.status, req.ip);
  }
}
