import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { AGENT_FEEDBACK_PER_HOUR, type AgentFeedbackInput } from '@pvh/shared';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';

const FEEDBACK_SOURCES = ['chat', 'study'];
const NOT_FOUND = 'Không tìm thấy lượt trả lời này';

// Bước 42 – đánh giá 👍/👎 một lượt trả lời của chatbot (nhân sự, học sinh; khách chưa có). Chỉ người đã tạo lượt đó (userId
// của dòng audit agent.chat) đánh giá được – lượt của người khác hay không phải lượt trò chuyện đều 404 như nhau. Không lưu
// nội dung: chỉ nguồn, đánh giá, lý do và TÊN tool lấy từ audit của lượt.
@Injectable()
export class AgentFeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimitService,
  ) {}

  async rate(user: AuthUser, input: AgentFeedbackInput): Promise<{ ok: true }> {
    const { count } = await this.limits.increment('agent-feedback', user.id, 3600);
    if (count > AGENT_FEEDBACK_PER_HOUR) throw new HttpException('Bạn đánh giá quá nhiều lần, thử lại sau.', HttpStatus.TOO_MANY_REQUESTS);
    const run = await this.prisma.auditLog.findUnique({
      where: { id: BigInt(input.runId) },
      select: { id: true, userId: true, action: true, payload: true },
    });
    const params = (run?.payload as { params?: { source?: string; tools?: unknown } } | null)?.params;
    const source = params?.source ?? 'chat';
    if (!run || run.action !== 'agent.chat' || run.userId?.toString() !== user.id || !FEEDBACK_SOURCES.includes(source)) {
      throw new NotFoundException(NOT_FOUND);
    }
    const tools = Array.isArray(params?.tools) ? params.tools.filter((t): t is string => typeof t === 'string').slice(0, 30) : [];
    const reason = input.rating === 'DOWN' ? (input.reason ?? null) : null;
    await this.prisma.agentFeedback.upsert({
      where: { runId_userId: { runId: run.id, userId: BigInt(user.id) } },
      create: { runId: run.id, userId: BigInt(user.id), source, rating: input.rating, reason, tools },
      update: { rating: input.rating, reason },
    });
    return { ok: true };
  }
}
