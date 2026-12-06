import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialCardsService } from './social-cards.service.js';

// Mạng xã hội (bước 54). Quyền kiểm trong service TRƯỚC khi đọc body (body nhận thô, service tự kiểm bằng zod sau quyền).
@Controller('social')
export class SocialController {
  constructor(
    private readonly accounts: SocialAccountsService,
    private readonly cards: SocialCardsService,
  ) {}

  @Get('accounts')
  list(@CurrentUser() user: AuthUser) {
    return this.accounts.list(user);
  }

  @Put('accounts/facebook')
  connect(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    return this.accounts.connectFacebook(user, body, req.ip);
  }

  @Post('accounts/facebook/check')
  @HttpCode(200)
  check(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.accounts.checkNow(user, req.ip);
  }

  @Delete('accounts/facebook')
  @HttpCode(204)
  async disconnect(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    await this.accounts.disconnectFacebook(user, body, req.ip);
  }

  @Post('cards')
  createCard(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    return this.cards.create(user, body, req.ip);
  }
}
