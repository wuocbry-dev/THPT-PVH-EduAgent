import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PUBLIC_HISTORY_TURNS, type AssistReplyDto } from '@pvh/shared';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import { AgentService, type AgentRunOptions, type PreparedChat } from '../agent/agent.service.js';
import { normalizeReplyLinks, sanitizeHistory } from '../agent/assist-text.js';
import { EventsService } from '../events/events.service.js';
import { PublicSiteService } from '../public-site/public-site.service.js';
import type { PublicAskInput } from '../study/dto/study.dto.js';
import { publicPrompt } from './public-prompt.js';
import { publicTools } from './public-tools.js';

// Khách trên website không có tài khoản: id rỗng (nhật ký ghi userId null), không vai trò, không quyền nào.
export const WEBSITE_VISITOR: AuthUser = {
  id: '',
  email: null,
  fullName: 'Khách trên website',
  roles: [],
  permissions: [],
  mustChangePassword: false,
};

// Bước 41 – ô "Hỏi nhà trường" trên website công khai. Agent chạy với tools 'none' + bộ tool chỉ đọc dữ liệu công khai
// (publicTools). Không đăng nhập, không lưu lịch sử phía máy chủ (trình duyệt gửi lại, là dữ liệu không tin cậy), không gửi
// Telegram. Công tắc `agent.public_enabled`, giới hạn theo IP và trần chi phí riêng ở AgentGuardService.
@Injectable()
export class PublicAssistantService {
  constructor(
    private readonly agent: AgentService,
    private readonly site: PublicSiteService,
    private readonly events: EventsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async ask(input: PublicAskInput, ip: string | undefined, now = new Date()): Promise<AssistReplyDto> {
    const { prepared, options } = await this.prepare(input, ip, now);
    const res = await this.agent.execute(prepared, input.message, options);
    return { reply: this.finish(res.reply ?? '') };
  }

  finish(reply: string): string {
    return normalizeReplyLinks(reply, this.config.get('WEB_ORIGIN', { infer: true }));
  }

  // Pha 1 (bước 42): công tắc, giới hạn theo IP, trần chi phí – trả mã HTTP trước khi mở luồng.
  async prepare(input: PublicAskInput, ip: string | undefined, now = new Date()): Promise<{ prepared: PreparedChat; options: AgentRunOptions }> {
    const history = sanitizeHistory(input.history, PUBLIC_HISTORY_TURNS);
    const prepared = await this.agent.begin({ user: WEBSITE_VISITOR, channel: 'web', source: 'public', ip: ip ?? 'unknown' }, input.message);
    return { prepared, options: { tools: 'none', extraTools: publicTools(this.site, this.events), systemPrompt: publicPrompt(history, now) } };
  }
}
