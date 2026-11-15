import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  adminNotifyLoginSchema,
  notifyEmailSchema,
  notifyLoginSchema,
  preferencesSchema,
  removeNotifyEmailSchema,
  tokenSchema,
  type AdminNotifyLoginInput,
  type NotifyEmailInput,
  type NotifyLoginInput,
  type PreferencesInput,
  type RemoveNotifyEmailInput,
  type TokenInput,
} from './dto/email-notify.dto.js';
import { EmailAddressService } from './email-address.service.js';
import { EmailPreferencesService } from './email-preferences.service.js';

// Bước 43 – địa chỉ nhận thông báo, cài đặt nhận email (của chính mình), xác minh và huỷ nhận (công khai), thư xác minh hàng
// loạt (ADMIN), số liệu email (Giám sát). Quyền kiểm trong service.
@Controller()
export class EmailNotifyController {
  constructor(
    private readonly addresses: EmailAddressService,
    private readonly prefs: EmailPreferencesService,
  ) {}

  @Get('me/notify-email')
  status(@CurrentUser() user: AuthUser) {
    return this.addresses.status(user);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Put('me/notify-email')
  setEmail(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(notifyEmailSchema)) body: NotifyEmailInput, @Req() req: Request) {
    return this.addresses.setNotifyEmail(user, body.email, body.password, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Delete('me/notify-email')
  removeEmail(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(removeNotifyEmailSchema)) body: RemoveNotifyEmailInput, @Req() req: Request) {
    return this.addresses.removeNotifyEmail(user, body.password, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('me/notify-email/resend')
  @HttpCode(200)
  resend(@CurrentUser() user: AuthUser) {
    return this.addresses.resend(user);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('me/login-email/verify')
  @HttpCode(200)
  verifyLogin(@CurrentUser() user: AuthUser) {
    return this.addresses.verifyLogin(user);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Put('me/notify-email/login')
  setLogin(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(notifyLoginSchema)) body: NotifyLoginInput, @Req() req: Request) {
    return this.addresses.setLoginUse(user, body.enabled, body.password, req.ip);
  }

  @Put('users/:id/notify-email-login')
  setLoginFor(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(adminNotifyLoginSchema)) body: AdminNotifyLoginInput, @Req() req: Request) {
    return this.addresses.setLoginUseFor(user, id, body.enabled, req.ip);
  }

  @Get('me/notification-preferences')
  getPrefs(@CurrentUser() user: AuthUser) {
    return this.prefs.get(user);
  }

  @Put('me/notification-preferences')
  putPrefs(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(preferencesSchema)) body: PreferencesInput, @Req() req: Request) {
    return this.prefs.put(user, body, req.ip);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('public/email/verify')
  @HttpCode(200)
  verify(@Body(new ZodValidationPipe(tokenSchema)) body: TokenInput, @Req() req: Request) {
    return this.addresses.verify(body.token, req.ip);
  }

  // Trang /huy-nhan-email gửi { token } (JSON); ứng dụng thư gửi POST theo List-Unsubscribe với token trong query.
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('public/email/unsubscribe')
  @HttpCode(200)
  unsubscribe(@Body() body: unknown, @Query('token') queryToken: string | undefined, @Req() req: Request) {
    const raw = typeof body === 'object' && body !== null && 'token' in body ? (body as { token: unknown }).token : queryToken;
    const parsed = tokenSchema.safeParse({ token: raw });
    if (!parsed.success) throw new BadRequestException('Link huỷ nhận không hợp lệ.');
    return this.prefs.unsubscribe(parsed.data.token, req.ip);
  }

  @Post('email-verification/bulk')
  @HttpCode(200)
  bulkVerify(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.addresses.sendBulkVerification(user, req.ip);
  }

  @Get('monitoring/email')
  stats(@CurrentUser() user: AuthUser) {
    return this.prefs.stats(user);
  }
}
