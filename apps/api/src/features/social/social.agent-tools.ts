import { tool } from '@anthropic-ai/claude-agent-sdk';
import { Injectable } from '@nestjs/common';
import { SOCIAL_CARD_FIELD_LIMITS, SOCIAL_CARD_TEMPLATES, SOCIAL_STATUS_NAMES, SOCIAL_TEXT_MAX, SOCIAL_ZALO_TITLE_MAX } from '@pvh/shared';
import { z } from 'zod';
import { jsonResult, type AgentContext, type AgentToolProvider } from '../agent/agent-tool.js';
import { SocialPostsService } from './social-posts.service.js';
import { socialVoiceText } from './social-voice.js';

const L = SOCIAL_CARD_FIELD_LIMITS;
const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');

// Bước 54 – tool mạng xã hội (bảng quy tắc ở agent-tool-rules.ts). Agent tự viết chữ theo quy tắc giọng văn rồi truyền vào tool;
// tool KHÔNG gọi AI lồng bên trong. Tool soạn nháp và xem danh sách; hẹn/huỷ ở SocialConfirmAgentTools (xác nhận 2 bước).
@Injectable()
export class SocialAgentTools implements AgentToolProvider {
  constructor(private readonly social: SocialPostsService) {}

  buildTools(ctx: AgentContext) {
    return [
      tool(
        'draft_social_post',
        `Soạn NHÁP một bài mạng xã hội của trường (Facebook và/hoặc Zalo) từ bài đã đăng/đã hẹn trên website, sự kiện toàn trường, hoặc bài tự do ngắn (giới thiệu trường, chúc mừng). Hệ thống vẽ ảnh thẻ theo mẫu của trường từ các ô chữ bạn đưa. Chưa đăng gì; muốn đăng thì gọi schedule_social_post (người dùng phải xác nhận). Không chia sẻ thông báo nội bộ, điểm, dữ liệu học sinh.\n\n${socialVoiceText()}`,
        {
          sourceKind: z.enum(['POST', 'EVENT', 'FREE']).describe('POST = bài website (id từ list_posts), EVENT = sự kiện toàn trường, FREE = bài tự do ≤ 1.000 ký tự'),
          sourceId: id.optional().describe('id bài (POST) hoặc id sự kiện (EVENT)'),
          channels: z.array(z.enum(['FACEBOOK', 'ZALO'])).min(1).max(2),
          facebookText: z.string().max(SOCIAL_TEXT_MAX).optional().describe('Chữ bài Facebook (3–6 câu, không cần tự thêm liên kết hay hashtag cố định)'),
          zaloTitle: z.string().max(SOCIAL_ZALO_TITLE_MAX).optional(),
          zaloText: z.string().max(SOCIAL_TEXT_MAX).optional(),
          template: z.enum(SOCIAL_CARD_TEMPLATES),
          headline: z.string().max(L.headline),
          badge: z.string().max(L.badge).optional(),
          subline: z.string().max(L.subline).optional(),
          bigNumber: z.string().max(L.bigNumber).optional(),
          bigLabel: z.string().max(L.bigLabel).optional(),
          quoteSource: z.string().max(L.source).optional().describe('Mẫu learning: nguồn câu trích'),
          photoMediaIds: z.array(id).max(3).optional().describe('Ảnh thật (ảnh của bài nguồn hoặc ảnh người dùng gửi); mẫu news cần ít nhất 1'),
        },
        async (args) => {
          const source =
            args.sourceKind === 'POST'
              ? { kind: 'POST' as const, postId: args.sourceId ?? '' }
              : args.sourceKind === 'EVENT'
                ? { kind: 'EVENT' as const, eventId: args.sourceId ?? '' }
                : { kind: 'FREE' as const };
          const dto = await this.social.draftWithCard(
            ctx.user,
            {
              source,
              channels: args.channels,
              facebookText: args.facebookText ?? null,
              zaloTitle: args.zaloTitle ?? null,
              zaloText: args.zaloText ?? null,
              template: args.template,
              cardFields: { headline: args.headline, badge: args.badge, subline: args.subline, bigNumber: args.bigNumber, bigLabel: args.bigLabel, source: args.quoteSource },
              photoMediaIds: args.photoMediaIds ?? [],
            },
            ctx.channel,
          );
          if (args.photoMediaIds?.length) ctx.usedMediaIds?.push(...args.photoMediaIds);
          return jsonResult({
            socialPostId: dto.id,
            status: SOCIAL_STATUS_NAMES[dto.status],
            channels: dto.targets.map((t) => t.channel),
            photos: dto.photos.length,
            previewUrl: this.social.manageUrl(dto.id, ctx.user.roles),
            note: 'Đã lưu nháp (chưa đăng). Muốn đăng thì gọi schedule_social_post; người dùng phải bấm Xác nhận.',
          });
        },
      ),
      tool(
        'list_social_posts',
        'Xem bài mạng xã hội: sắp đăng (upcoming), đã đăng (published), cần chú ý (attention: lỗi, bỏ qua, Zalo chờ đăng tay), nháp (draft).',
        { tab: z.enum(['upcoming', 'published', 'attention', 'draft']).default('upcoming') },
        async (args) => {
          const list = await this.social.list(ctx.user, { tab: args.tab, page: 1 });
          return jsonResult({
            total: list.total,
            items: list.items.map((p) => ({
              socialPostId: p.id,
              source: p.source.title ?? 'Bài tự do',
              publishAt: p.publishAt,
              status: SOCIAL_STATUS_NAMES[p.status],
              channels: p.targets.map((t) => ({ channel: t.channel, status: SOCIAL_STATUS_NAMES[t.status], url: t.externalUrl })),
              previewUrl: this.social.manageUrl(p.id, ctx.user.roles),
            })),
          });
        },
        { annotations: { readOnlyHint: true } },
      ),
    ];
  }
}

// Hẹn đăng / huỷ: chỉ ĐỀ XUẤT (agent_actions), chạy khi chính người ra lệnh bấm Xác nhận. Bị bỏ khi tắt agent.sensitive_tools.
@Injectable()
export class SocialConfirmAgentTools implements AgentToolProvider {
  constructor(private readonly social: SocialPostsService) {}

  buildTools(ctx: AgentContext) {
    const pending = (action: Awaited<ReturnType<SocialPostsService['proposeSchedule']>>) => {
      if (!action.duplicate) ctx.pendingActions?.push(action);
      return jsonResult({
        status: 'PENDING_CONFIRMATION',
        description: action.description,
        expiresAt: action.expiresAt,
        note: action.duplicate ? 'Yêu cầu giống hệt đang chờ xác nhận.' : 'Chưa làm. Người dùng phải bấm Xác nhận (hết hạn sau 10 phút).',
      });
    };
    return [
      tool(
        'schedule_social_post',
        'Đề xuất hẹn đăng một bài mạng xã hội đã soạn (draft_social_post). Facebook đăng tự động đúng giờ; Zalo bán tự động (đúng giờ nhắc người hẹn đăng tay). Cần người dùng bấm Xác nhận.',
        {
          socialPostId: id,
          publishAt: z.iso.datetime({ offset: true }).optional().describe('Giờ đăng ISO 8601 có múi giờ, ví dụ 2026-12-08T07:00:00+07:00 (≥ 5 phút sau hiện tại, ≤ 30 ngày)'),
          now: z.boolean().optional().describe('true = đăng ngay khi người dùng xác nhận'),
        },
        async (args) => pending(await this.social.proposeSchedule(ctx.user, args.socialPostId, { publishAt: args.publishAt, now: args.now }, ctx.channel)),
      ),
      tool(
        'cancel_social_post',
        'Đề xuất huỷ hẹn đăng một bài mạng xã hội (các kênh chưa đăng). Cần người dùng bấm Xác nhận.',
        { socialPostId: id },
        async (args) => pending(await this.social.proposeCancel(ctx.user, args.socialPostId, ctx.channel)),
      ),
    ];
  }
}
