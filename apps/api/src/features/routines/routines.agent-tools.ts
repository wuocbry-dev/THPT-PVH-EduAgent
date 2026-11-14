import { tool } from '@anthropic-ai/claude-agent-sdk';
import { Injectable } from '@nestjs/common';
import { ROUTINE_PROMPT_MAX, ROUTINE_TITLE_MAX } from '@pvh/shared';
import { z } from 'zod';
import { jsonResult, type AgentContext, type AgentToolProvider } from '../agent/agent-tool.js';
import { RoutinesService } from './routines.service.js';

// Bước 38 – tool tạo tác vụ định kỳ. KHÔNG tạo ngay: chỉ kiểm tra và đề xuất, người dùng bấm Xác nhận mới lưu.
// Tác vụ chạy về sau chỉ có tool đọc (readonly-tools.ts) và chạy thay mặt đúng người này với quyền tại lúc chạy.
@Injectable()
export class RoutinesAgentTools implements AgentToolProvider {
  constructor(private readonly routines: RoutinesService) {}

  buildTools(ctx: AgentContext) {
    return [
      tool(
        'create_routine',
        'Đề xuất một tác vụ tự động định kỳ cho chính người dùng (ví dụ "mỗi thứ Sáu 16:00 tổng hợp tiến độ việc tôi giao gửi tôi"). ' +
          'Tác vụ chỉ được xem và tổng hợp (không tạo, sửa, duyệt hay đăng gì), kết quả gửi riêng cho người dùng. ' +
          'Cần người dùng bấm Xác nhận mới tạo; hãy nói rõ đang chờ xác nhận.',
        {
          title: z.string().max(ROUTINE_TITLE_MAX).describe('Tên ngắn của tác vụ, ví dụ "Tổng hợp việc đã giao"'),
          prompt: z
            .string()
            .max(ROUTINE_PROMPT_MAX)
            .describe('Việc trợ lý sẽ làm mỗi lần chạy, viết như một lời nhắn, ví dụ "Tổng hợp tiến độ các việc tôi đã giao, nêu việc quá hạn"'),
          frequency: z.enum(['DAILY', 'WEEKLY']).describe('DAILY = hằng ngày, WEEKLY = hằng tuần vào các thứ trong weekdays'),
          weekdays: z.array(z.number().int().min(1).max(7)).optional().describe('Với WEEKLY: 1 = Thứ Hai … 7 = Chủ nhật'),
          time: z.string().describe('Giờ chạy HH:mm theo giờ Việt Nam, ví dụ 16:00'),
          channel: z.enum(['auto', 'telegram', 'web']).optional().describe('Nơi nhận kết quả; mặc định auto (Telegram nếu đã liên kết)'),
        },
        async (args) => {
          const action = await this.routines.propose(ctx.user, { ...args, weekdays: args.weekdays ?? [] }, ctx.channel);
          if (!action.duplicate) ctx.pendingActions?.push(action);
          return jsonResult({
            status: 'PENDING_CONFIRMATION',
            description: action.description,
            expiresAt: action.expiresAt,
            note: action.duplicate
              ? 'Yêu cầu giống hệt đang chờ xác nhận, không tạo thêm. Nhắc người dùng bấm nút ở tin nhắn trước.'
              : 'Chưa tạo. Người dùng phải bấm Xác nhận (hết hạn sau 10 phút). Hãy báo đang chờ xác nhận.',
          });
        },
      ),
    ];
  }
}
