import { createSdkMcpServer, query, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { ForbiddenException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AGENT_DOCUMENTS_PER_CHAT, type AgentChatResponse } from '@pvh/shared';
import { estimateStoppedCost } from './agent-guard-rules.js';
import type { Env } from '../../config/env.validation.js';
import { isStudentOnly } from '../../common/guards/permission.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SENSITIVE_PROVIDERS } from './agent-tool-providers.js';
import { offeredTools } from './agent-tool-rules.js';
import { AgentGuardService, type ChatTicket } from './agent-guard.service.js';
import { AgentRunError, runnerLabel, runSettings, type AgentEffort } from './agent-run-settings.js';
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
  // Bước 42: huỷ lượt giữa chừng (người dùng bấm Dừng, rớt kết nối, hỏi ở cửa sổ khác, quá thời gian).
  signal?: AbortSignal;
  // Bước 44: CHỈ trợ lý tìm tài liệu (features/library-scout) truyền tuỳ chọn này – bật tool tìm kiếm web phía máy chủ của
  // SDK giới hạn trong các tên miền được phép; `allows` kiểm lại tên miền ở MỖI lần gọi (canUseTool). Không bao giờ WebFetch.
  webSearch?: WebSearchPolicy;
  // Số lượt tối đa của lần chạy này (mặc định AGENT_MAX_TURNS); trợ lý tìm tài liệu cần nhiều lượt hơn một câu hỏi.
  maxTurns?: number;
  // Bước 46: model, trần chi phí mỗi lượt, effort riêng – CHỈ nguồn chạy nền dùng được (runSettings bỏ qua với nguồn chat,
  // study, public, quiz_draft). Trợ lý tìm tài liệu dùng LIBRARY_SCOUT_MODEL/…_RUN_BUDGET_USD/…_EFFORT.
  model?: string;
  maxBudgetUsd?: number;
  effort?: AgentEffort;
}

export interface WebSearchPolicy {
  domains: string[];
  allows: (domain: string) => boolean;
}

// Tool tìm kiếm web có sẵn của SDK (chạy phía máy chủ Anthropic). Chỉ trợ lý tìm tài liệu dùng.
export const WEB_SEARCH_TOOL = 'WebSearch';

// Mỗi lần Claude gọi WebSearch: chỉ nhận khi mọi tên miền yêu cầu nằm trong danh sách được phép; luôn ép allowed_domains về
// đúng danh sách (Claude bỏ trống hay thêm tên miền lạ đều không có tác dụng). Tool khác (ngoài MCP đã cho phép) bị từ chối.
export function webSearchGate(policy: WebSearchPolicy): CanUseTool {
  return async (toolName, input) => {
    if (toolName !== WEB_SEARCH_TOOL) return { behavior: 'deny', message: 'Tool này không được phép' };
    const asked = Array.isArray(input.allowed_domains) ? input.allowed_domains.map(String) : [];
    if (asked.some((d) => !policy.allows(d))) return { behavior: 'deny', message: 'Chỉ tìm trong các nguồn được phép của thư viện' };
    const domains = asked.length > 0 ? asked : policy.domains;
    if (domains.length === 0) return { behavior: 'deny', message: 'Chưa có nguồn nào đang bật' };
    return { behavior: 'allow', updatedInput: { query: typeof input.query === 'string' ? input.query.slice(0, 300) : '', allowed_domains: domains } };
  };
}

// Bước 42: lượt đã qua kiểm tra (pha 1), sẵn sàng gọi Claude (pha 2). Luồng chữ chạy kiểm xong rồi mới mở kết nối SSE.
export interface PreparedChat {
  ctx: AgentContext;
  ticket: ChatTicket;
}

export interface ChatOutcome extends AgentChatResponse {
  // Id dòng audit agent.chat của lượt (đánh giá 👍/👎), null khi không ghi được.
  runId?: string | null;
  stopped?: boolean;
}

interface RunResult extends AgentChatResponse {
  stopped: boolean;
  costEstimated: boolean;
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

  async chat(base: AgentContext, message: string, options: AgentRunOptions = {}): Promise<ChatOutcome> {
    return this.execute(await this.begin(base, message), message, options);
  }

  // Pha 1: mọi kiểm tra trước khi gọi Claude (học sinh dùng trợ lý nhân sự, công tắc, hạn mức, trần chi phí). Lỗi ở đây trả
  // mã HTTP như thường – luồng chữ chạy chỉ mở sau khi pha này qua.
  async begin(base: AgentContext, message: string): Promise<PreparedChat> {
    // Bước 41: học sinh không dùng Trợ lý AI của nhân sự (web, Telegram); em hỏi bài ở mục "Hỏi bài" (nguồn `study`,
    // chỉ tool tìm trong tài liệu em được đọc).
    if ((base.source ?? 'chat') === 'chat' && isStudentOnly(base.user)) throw new ForbiddenException(STUDENT_AGENT_TEXT);
    // Mỗi lượt chat có bộ gom riêng cho hành động chờ xác nhận mà tool nhạy cảm đề xuất.
    // Bước 39: mỗi lượt đọc tối đa AGENT_DOCUMENTS_PER_CHAT tài liệu (các tệp gửi gần nhất).
    const documents = base.documents?.slice(-AGENT_DOCUMENTS_PER_CHAT);
    const ctx: AgentContext = { ...base, documents, pendingActions: [], usedMediaIds: [], toolsUsed: [] };
    // Bước 27: công tắc khẩn cấp và hạn mức kiểm tra trước khi gọi Claude (không tốn chi phí khi bị chặn).
    const ticket = await this.guard.beforeChat(ctx, message);
    return { ctx, ticket };
  }

  // Pha 2: gọi Claude, cộng chi phí, ghi audit agent.chat (chỉ số liệu; lượt bị dừng: stopped + chi phí ước tính).
  async execute({ ctx, ticket }: PreparedChat, message: string, options: AgentRunOptions = {}): Promise<ChatOutcome> {
    let outcome: RunResult | undefined;
    let failure: unknown;
    try {
      outcome = await this.run(ctx, message, options);
    } catch (err) {
      failure = err;
    }
    // Bước 46: lượt lỗi vẫn có chi phí thật (AgentRunError) → cộng vào bộ đếm ngày của nhóm nguồn, audit ghi subtype.
    const runError = failure instanceof AgentRunError ? failure : null;
    const runId = await this.guard.afterChat(ctx, ticket, {
      ok: !!outcome,
      costUsd: outcome?.costUsd ?? runError?.costUsd,
      numTurns: outcome?.numTurns ?? runError?.numTurns,
      stopped: outcome?.stopped,
      costEstimated: outcome?.costEstimated,
      subtype: runError?.subtype,
    });
    if (!outcome) throw failure;
    const { costEstimated: _estimated, ...response } = outcome;
    return { ...response, runId };
  }

  // Bộ tool của người dùng. Thứ tự lọc (bước 47): quyền thật của người hỏi theo bảng AGENT_TOOL_RULES (bỏ tool không dùng
  // được, sắp theo thứ tự cố định của bảng) → công tắc `agent.sensitive_tools` (bỏ nhóm xác nhận 2 bước) → `readonly`
  // (tác vụ định kỳ: luôn bỏ nhóm xác nhận 2 bước, chỉ giữ tool đọc) → tool riêng của lượt (`extra`, không lọc).
  // Service vẫn kiểm quyền như cũ; tác vụ định kỳ lọc theo quyền của chủ ĐỌC LẠI lúc chạy.
  async buildTools(ctx: AgentContext, mode: 'all' | 'readonly' | 'none' = 'all', extra: AgentTool[] = []): Promise<AgentTool[]> {
    const sensitive = mode === 'all' && (await this.guard.sensitiveToolsEnabled());
    const isSensitive = (p: AgentToolProvider) => SENSITIVE_PROVIDERS.some((cls) => p instanceof cls);
    let tools =
      mode === 'none'
        ? []
        : offeredTools(
            ctx.user,
            this.providers.filter((p) => sensitive || !isSensitive(p)).flatMap((p) => p.buildTools(ctx)),
            (name) => this.logger.error(`Tool "${name}" chưa khai trong AGENT_TOOL_RULES nên bị bỏ khỏi bộ tool`),
          );
    if (mode === 'readonly') tools = readonlyTools(tools);
    ctx.toolsOffered = tools.length + extra.length;
    return [...tools, ...extra].map((t) => withAudit(t, ctx, this.audit, () => this.guard.toolDenied(ctx)));
  }

  private async run(ctx: AgentContext, message: string, options: AgentRunOptions): Promise<RunResult> {
    const claudeEnv = this.buildClaudeEnv();
    // Bước 42: huỷ lượt SDK khi tín hiệu từ ngoài (Dừng, rớt kết nối…) bật.
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    if (options.signal?.aborted) abort.abort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });
    // Token đếm từ sự kiện luồng, để ước tính chi phí khi lượt bị dừng (SDK không trả chi phí trong trường hợp đó).
    const usage = { inputTokens: 0, outputTokens: 0 };
    let messageOutput = 0;
    let partial = '';
    let turns = 0;

    // Bộ tool được dựng theo từng người dùng: mỗi tool đã gắn sẵn user để kiểm tra quyền (tính tại lúc chạy).
    const tools = await this.buildTools(ctx, options.tools ?? 'all', options.extraTools ?? []);
    const webSearch = options.webSearch && options.webSearch.domains.length > 0 ? options.webSearch : null;
    const settings = runSettings(ctx.source ?? 'chat', options, {
      model: this.config.get('AGENT_MODEL', { infer: true }),
      maxBudgetUsd: this.config.get('AGENT_MAX_BUDGET_USD', { infer: true }),
    });

    const conversation = query({
      prompt: message,
      options: {
        model: settings.model,
        ...(settings.effort ? { effort: settings.effort } : {}),
        systemPrompt: options.systemPrompt ?? buildSystemPrompt(ctx, { toolNames: tools.map((t) => t.name) }),
        // Tắt toàn bộ tool có sẵn của Claude Code (Bash, Read, Edit, WebFetch...):
        // agent chỉ được dùng các tool nghiệp vụ của hệ thống. Bước 44: riêng trợ lý tìm tài liệu có thêm WebSearch.
        tools: webSearch ? [WEB_SEARCH_TOOL] : [],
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
        // WebSearch không nằm trong allowedTools: SDK hỏi canUseTool ở mỗi lần gọi (kiểm tên miền).
        permissionMode: webSearch ? 'default' : 'dontAsk',
        ...(webSearch ? { canUseTool: webSearchGate(webSearch) } : {}),
        // Không đọc ~/.claude hay CLAUDE.md trên máy chủ, không lưu phiên ra đĩa.
        settingSources: [],
        persistSession: false,
        maxTurns: options.maxTurns ?? this.config.get('AGENT_MAX_TURNS', { infer: true }),
        maxBudgetUsd: settings.maxBudgetUsd,
        env: claudeEnv,
        abortController: abort,
        // Bước 42: chỉ nhận sự kiện từng phần khi có người nghe (khung chat theo luồng).
        includePartialMessages: !!ctx.emit,
      },
    });

    const stopped = (): RunResult => ({
      reply: partial,
      numTurns: turns,
      costUsd: estimateStoppedCost({ inputTokens: usage.inputTokens, outputTokens: usage.outputTokens + messageOutput }),
      costEstimated: true,
      stopped: true,
      pendingActions: ctx.pendingActions ?? [],
      usedMediaIds: ctx.usedMediaIds ?? [],
    });
    try {
      for await (const msg of conversation) {
        if (msg.type === 'stream_event') {
          const event = msg.event;
          if (event.type === 'message_start') {
            usage.outputTokens += messageOutput;
            messageOutput = event.message.usage?.output_tokens ?? 0;
            const u = event.message.usage;
            usage.inputTokens += (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);
            turns++;
          } else if (event.type === 'message_delta') {
            messageOutput = event.usage?.output_tokens ?? messageOutput;
          } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta' && event.delta.text) {
            partial += event.delta.text;
            ctx.emit?.({ type: 'delta', text: event.delta.text });
          }
          continue;
        }
        if (msg.type !== 'result') continue;
      // Lỗi API (sai key, hết credit, hết hạn mức...) vẫn về dạng `success` với
      // is_error = true và nội dung lỗi trong `result`, nên phải kiểm tra cả hai.
        if (msg.subtype === 'success' && !msg.is_error) {
          return {
            reply: msg.result,
            numTurns: msg.num_turns,
            costUsd: msg.total_cost_usd,
            costEstimated: false,
            stopped: false,
            pendingActions: ctx.pendingActions ?? [],
            usedMediaIds: ctx.usedMediaIds ?? [],
          };
        }
        if (abort.signal.aborted) return stopped();
        const detail = msg.subtype === 'success' ? msg.result : msg.errors.join('; ');
        const subtype = msg.subtype === 'success' ? 'error_api' : msg.subtype;
        this.logger.error(`Agent dừng với lỗi ${subtype}: ${detail} (${runnerLabel(ctx.source ?? 'chat', ctx.user.id)})`);
        // Bước 46: kết quả lỗi vẫn có total_cost_usd → mang theo để execute cộng vào bộ đếm chi phí.
        throw new AgentRunError(subtype, msg.total_cost_usd ?? 0, msg.num_turns ?? turns);
      }
    } catch (err) {
      if (abort.signal.aborted) return stopped();
      throw err;
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
    if (abort.signal.aborted) return stopped();
    throw new AgentRunError('error_no_result', 0, turns);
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
