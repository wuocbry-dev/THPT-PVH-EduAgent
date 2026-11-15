import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { formatSseEvent, SSE_PING, type AssistantStreamEvent } from '@pvh/shared';
import type { Response } from 'express';
import { describeError } from '../../common/logging/log-format.js';
import type { Env } from '../../config/env.validation.js';
import { AgentService, type AgentRunOptions, type PreparedChat } from './agent.service.js';

// Khách: tối đa ngần này luồng đang chạy cùng lúc trên một IP (nhiều người có thể dùng chung một IP, nên không huỷ luồng
// của nhau – quá thì 429).
export const GUEST_STREAMS_PER_IP = 3;
const PING_MS = 15_000;
const REPLACED_TEXT = 'Đã dừng vì bạn vừa hỏi ở cửa sổ khác.';
const TIMEOUT_TEXT = 'Câu trả lời quá thời gian cho phép nên đã dừng. Bạn thử hỏi ngắn gọn hơn nhé.';

type StopReason = 'client' | 'replaced' | 'timeout';

interface ActiveStream {
  abort: AbortController;
  reason: StopReason | null;
}

// Bước 42 – trả lời theo luồng (SSE) cho khung chat. Mọi kiểm tra đã xong ở pha 1 (AgentService.begin / prepare của
// study, public) trước khi gọi tới đây, nên lỗi quyền/hạn mức luôn là mã HTTP thường, không phải luồng mở rồi mới báo.
// - Sự kiện: delta (chữ), tool (tên + nhãn tiếng Việt, KHÔNG tham số/kết quả), action/plan (thẻ xác nhận), done, error.
// - Dừng: trình duyệt huỷ fetch → kết nối đóng → huỷ lượt SDK; chi phí ước tính vẫn cộng, audit ghi stopped.
// - Người đã đăng nhập: luồng mới huỷ luồng cũ của chính người đó (tab cũ nhận "Đã dừng vì bạn vừa hỏi ở cửa sổ khác").
//   Khách: tối đa GUEST_STREAMS_PER_IP luồng mỗi IP, không huỷ luồng của người khác.
// - Giữ kết nối sống: dòng chú thích ": ping" mỗi 15 giây khi chưa có sự kiện (tunnel/proxy không cắt khi tool chạy lâu).
// Danh sách luồng giữ trong bộ nhớ (API chạy một tiến trình).
@Injectable()
export class AssistantStreamService {
  private readonly logger = new Logger(AssistantStreamService.name);
  private readonly byUser = new Map<string, ActiveStream>();
  private readonly byIp = new Map<string, number>();
  // Đổi được trong test.
  pingMs = PING_MS;

  constructor(
    private readonly agent: AgentService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // Giữ chỗ một luồng cho khách (gọi TRƯỚC pha kiểm tra để khỏi trừ hạn mức khi đã đủ luồng); trả hàm nhả chỗ.
  reserveGuest(ip: string | undefined): () => void {
    const key = ip ?? 'unknown';
    const count = this.byIp.get(key) ?? 0;
    if (count >= GUEST_STREAMS_PER_IP) {
      throw new HttpException('Đang có nhiều câu hỏi từ mạng này, thử lại sau ít giây.', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.byIp.set(key, count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.byIp.get(key) ?? 1) - 1;
      if (left <= 0) this.byIp.delete(key);
      else this.byIp.set(key, left);
    };
  }

  async stream(
    res: Response,
    prepared: PreparedChat,
    message: string,
    options: AgentRunOptions,
    finish: (reply: string) => string,
    owner: { userId?: string; release?: () => void; feedback: boolean },
  ): Promise<void> {
    const active: ActiveStream = { abort: new AbortController(), reason: null };
    if (owner.userId) {
      const previous = this.byUser.get(owner.userId);
      if (previous) {
        previous.reason = 'replaced';
        previous.abort.abort();
      }
      this.byUser.set(owner.userId, active);
    }
    const stop = (reason: StopReason) => {
      if (active.abort.signal.aborted) return;
      active.reason ??= reason;
      active.abort.abort();
    };

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    // no-transform: Next (rewrite /api) và proxy không nén/gom buffer; X-Accel-Buffering: nginx không giữ lại.
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let finished = false;
    let last = Date.now();
    const write = (chunk: string) => {
      if (finished || res.writableEnded || res.destroyed) return;
      res.write(chunk);
      last = Date.now();
    };
    const send = (event: AssistantStreamEvent) => write(formatSseEvent(event));
    // Kết nối đóng trước khi xong (bấm Dừng, đóng tab, rớt mạng) → huỷ lượt.
    res.on('close', () => {
      if (!finished) stop('client');
    });
    const ping = setInterval(() => {
      if (Date.now() - last >= this.pingMs - 50) write(SSE_PING);
    }, Math.max(50, Math.floor(this.pingMs / 3)));
    const timer = setTimeout(() => stop('timeout'), this.config.get('AGENT_STREAM_TIMEOUT_SEC', { infer: true }) * 1000);

    prepared.ctx.emit = send;
    try {
      const out = await this.agent.execute(prepared, message, { ...options, signal: active.abort.signal });
      if (active.reason === 'replaced') send({ type: 'error', code: 'replaced', message: REPLACED_TEXT });
      else if (active.reason === 'timeout') send({ type: 'error', code: 'timeout', message: TIMEOUT_TEXT });
      send({ type: 'done', reply: finish(out.reply ?? ''), runId: owner.feedback ? (out.runId ?? null) : null, stopped: !!out.stopped });
    } catch (err) {
      const text = err instanceof HttpException ? err.message : 'Trợ lý chưa trả lời được lúc này, bạn thử lại sau ít phút.';
      if (!(err instanceof HttpException)) this.logger.error(`Lượt trả lời theo luồng lỗi: ${describeError(err)}`);
      send({ type: 'error', message: text });
    } finally {
      finished = true;
      clearInterval(ping);
      clearTimeout(timer);
      prepared.ctx.emit = undefined;
      if (owner.userId && this.byUser.get(owner.userId) === active) this.byUser.delete(owner.userId);
      owner.release?.();
      if (!res.writableEnded) res.end();
    }
  }
}
