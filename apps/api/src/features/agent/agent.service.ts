import { createSdkMcpServer, query } from '@anthropic-ai/claude-agent-sdk';
import {
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AGENT_DOCUMENTS_PER_CHAT, type AgentChatResponse } from '@pvh/shared';
import type { Env } from '../../config/env.validation.js';
import { isStudentOnly } from '../../common/guards/permission.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SENSITIVE_PROVIDERS } from './agent-tool-providers.js';
import { AgentGuardService } from './agent-guard.service.js';
import {
  AGENT_TOOL_PROVIDERS,
  type AgentContext,
  type AgentTool,
  type AgentToolProvider,
} from './agent-tool.js';
import { buildSystemPrompt } from './prompts/system-prompt.js';
import { readonlyTools } from './readonly-tools.js';
import { withAudit } from './with-audit.js';

const MCP_SERVER_NAME = 'eduagent';
export const STUDENT_AGENT_TEXT = 'Học sinh dùng mục “Hỏi bài” trong cổng học sinh trên web để hỏi Trợ lý học tập.';

// Bước 38: tuỳ chọn cho lượt chạy tự động (bản tin, chẩn đoán, tác vụ định kỳ). Mặc định giống người dùng nhắn.
export interface AgentRunOptions {
  // all = mọi tool của người dùng; readonly = chỉ tool đọc (danh sách viết tay ở readonly-tools.ts); none = không tool.
  tools?: 'all' | 'readonly' | 'none';
  // Tool riêng của lượt này (vd. tool chỉ đọc của trực hệ thống), cũng được bọc audit.
  extraTools?: AgentTool[];
  // Thay system prompt mặc định (bản tin, chẩn đoán dùng prompt riêng, ngắn).
  systemPrompt?: string;
}

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuditLogService,
    private readonly guard: AgentGuardService,
    @Inject(AGENT_TOOL_PROVIDERS)
    private readonly providers: AgentToolProvider[],
  ) {}

  async chat(base: AgentContext, message: string, options: AgentRunOptions = {}): Promise<AgentChatResponse> {
    // Bước 41: học sinh không dùng Trợ lý AI của nhân sự (web, Telegram); em hỏi bài ở mục "Hỏi bài" (nguồn `study`,
    // chỉ tool tìm trong tài liệu em được đọc).
    if ((base.source ?? 'chat') === 'chat' && isStudentOnly(base.user)) throw new ForbiddenException(STUDENT_AGENT_TEXT);
    // Mỗi lượt chat có bộ gom riêng cho hành động chờ xác nhận mà tool nhạy cảm đề xuất.
    // Bước 39: mỗi lượt đọc tối đa AGENT_DOCUMENTS_PER_CHAT tài liệu (các tệp gửi gần nhất).
    const documents = base.documents?.slice(-AGENT_DOCUMENTS_PER_CHAT);
    const ctx: AgentContext = { ...base, documents, pendingActions: [], usedMediaIds: [] };
    // Bước 27: công tắc khẩn cấp và hạn mức kiểm tra trước khi gọi Claude (không tốn chi phí khi bị chặn).
    const ticket = await this.guard.beforeChat(ctx, message);
    let result: { ok: boolean; costUsd?: number; numTurns?: number } = { ok: false };
    try {
      const response = await this.run(ctx, message, options);
      result = { ok: true, costUsd: response.costUsd, numTurns: response.numTurns };
      return response;
    } finally {
      await this.guard.afterChat(ctx, ticket, result);
    }
  }

  // Bộ tool của người dùng; tắt `agent.sensitive_tools` thì bỏ hẳn nhóm tool xác nhận 2 bước.
  // `readonly` (tác vụ định kỳ): luôn bỏ nhóm xác nhận 2 bước và chỉ giữ tool nằm trong danh sách đọc viết tay.
  async buildTools(ctx: AgentContext, mode: 'all' | 'readonly' | 'none' = 'all', extra: AgentTool[] = []): Promise<AgentTool[]> {
    const sensitive = mode === 'all' && (await this.guard.sensitiveToolsEnabled());
    const isSensitive = (p: AgentToolProvider) => SENSITIVE_PROVIDERS.some((cls) => p instanceof cls);
    let tools =
      mode === 'none'
        ? []
        : this.providers.filter((p) => sensitive || !isSensitive(p)).flatMap((p) => p.buildTools(ctx));
    if (mode === 'readonly') tools = readonlyTools(tools);
    return [...tools, ...extra].map((t) => withAudit(t, ctx, this.audit, () => this.guard.toolDenied(ctx)));
  }

  private async run(ctx: AgentContext, message: string, options: AgentRunOptions): Promise<AgentChatResponse> {
    const claudeEnv = this.buildClaudeEnv();

    // Bộ tool được dựng theo từng người dùng: mỗi tool đã gắn sẵn user để kiểm tra quyền (tính tại lúc chạy).
    const tools = await this.buildTools(ctx, options.tools ?? 'all', options.extraTools ?? []);

    const conversation = query({
      prompt: message,
      options: {
        model: this.config.get('AGENT_MODEL', { infer: true }),
        systemPrompt: options.systemPrompt ?? buildSystemPrompt(ctx),
        // Tắt toàn bộ tool có sẵn của Claude Code (Bash, Read, Edit, WebFetch...):
        // agent chỉ được dùng các tool nghiệp vụ của hệ thống.
        tools: [],
        mcpServers: {
          [MCP_SERVER_NAME]: createSdkMcpServer({
            name: MCP_SERVER_NAME,
            version: '1.0.0',
            tools,
          }),
        },
        // Chỉ dùng MCP server ở trên; bỏ qua .mcp.json, plugin và connector claude.ai trên máy chủ.
        strictMcpConfig: true,
        settings: { disableClaudeAiConnectors: true },
        allowedTools: tools.map((t) => `mcp__${MCP_SERVER_NAME}__${t.name}`),
        permissionMode: 'dontAsk',
        // Không đọc ~/.claude hay CLAUDE.md trên máy chủ, không lưu phiên ra đĩa.
        settingSources: [],
        persistSession: false,
        maxTurns: this.config.get('AGENT_MAX_TURNS', { infer: true }),
        maxBudgetUsd: this.config.get('AGENT_MAX_BUDGET_USD', { infer: true }),
        env: claudeEnv,
      },
    });

    for await (const msg of conversation) {
      if (msg.type !== 'result') continue;
      // Lỗi API (sai key, hết credit, hết hạn mức...) vẫn về dạng `success` với
      // is_error = true và nội dung lỗi trong `result`, nên phải kiểm tra cả hai.
      if (msg.subtype === 'success' && !msg.is_error) {
        return {
          reply: msg.result,
          numTurns: msg.num_turns,
          costUsd: msg.total_cost_usd,
          pendingActions: ctx.pendingActions ?? [],
          usedMediaIds: ctx.usedMediaIds ?? [],
        };
      }
      const detail =
        msg.subtype === 'success' ? msg.result : msg.errors.join('; ');
      this.logger.error(
        `Agent dừng với lỗi ${msg.subtype}: ${detail} (user ${ctx.user.id})`,
      );
      break;
    }
    throw new InternalServerErrorException(
      'AI Agent không hoàn thành được yêu cầu',
    );
  }

  // Biến môi trường cho tiến trình Claude Code mà Agent SDK khởi chạy.
  // Chỉ truyền đúng một loại credential: key Anthropic (x-api-key) hoặc token
  // gateway (Bearer). Giá trị `undefined` xoá biến kế thừa từ process.env.
  private buildClaudeEnv(): Record<string, string | undefined> {
    const authToken = this.config.get('ANTHROPIC_AUTH_TOKEN', { infer: true });
    const apiKey = this.config.get('ANTHROPIC_API_KEY', { infer: true });
    if (!authToken && !apiKey) {
      throw new ServiceUnavailableException(
        'Chưa cấu hình ANTHROPIC_API_KEY hoặc ANTHROPIC_AUTH_TOKEN cho AI Agent',
      );
    }
    const smallModel = this.config.get('AGENT_SMALL_MODEL', { infer: true });

    return {
      ...process.env,
      ANTHROPIC_AUTH_TOKEN: authToken,
      ANTHROPIC_API_KEY: authToken ? undefined : apiKey,
      ANTHROPIC_BASE_URL: this.config.get('ANTHROPIC_BASE_URL', {
        infer: true,
      }),
      ANTHROPIC_DEFAULT_HAIKU_MODEL: smallModel,
      API_TIMEOUT_MS: String(
        this.config.get('AGENT_API_TIMEOUT_MS', { infer: true }),
      ),
      // Máy chủ không cần telemetry, kiểm tra cập nhật... của Claude Code.
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_AGENT_SDK_CLIENT_APP: 'pvh-eduagent/0.1.0',
    };
  }
}
