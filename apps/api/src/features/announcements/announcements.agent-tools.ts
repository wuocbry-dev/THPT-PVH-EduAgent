import { tool } from '@anthropic-ai/claude-agent-sdk';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { jsonResult, type AgentContext, type AgentToolProvider } from '../agent/agent-tool.js';
import { AnnouncementsService } from './announcements.service.js';

// Bước 39 – soạn thông báo từ một câu: tool chỉ đọc tìm đối tượng (trong phạm vi được gửi). Gửi thông báo luôn đi qua
// kế hoạch xác nhận (propose_plan, bước send_announcement); không có tool gửi thẳng.
@Injectable()
export class AnnouncementsAgentTools implements AgentToolProvider {
  constructor(private readonly announcements: AnnouncementsService) {}

  buildTools({ user }: AgentContext) {
    return [
      tool(
        'find_audience',
        'Tìm đối tượng nhận thông báo/sự kiện từ chữ người dùng gõ ("lớp 10a1", "khối 11", "toàn trường", "giáo viên"), chỉ trong phạm vi người dùng được gửi. status = ok: dùng audience/gradeLevel/classId của target. status = ambiguous hoặc not_found: KHÔNG đoán, hỏi lại người dùng (nêu các lựa chọn trong options/suggestions).',
        { query: z.string().trim().min(1).max(100).describe('Đối tượng như người dùng viết, ví dụ "10A1", "khối 12"') },
        async ({ query }) => jsonResult(await this.announcements.findAudience(user, query)),
        { annotations: { readOnlyHint: true } },
      ),
    ];
  }
}
