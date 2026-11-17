import { ForbiddenException } from '@nestjs/common';
import { agentToolLabel } from '@pvh/shared';
import type { AuditLogService } from '../audit-log/audit-log.service.js';
import {
  errorResult,
  type AgentContext,
  type AgentTool,
} from './agent-tool.js';

// Ghi audit log cho mọi lần gọi tool, và trả lỗi (vd. thiếu quyền) về cho model
// dưới dạng tool error thay vì làm hỏng cả phiên. `onDenied` (bước 27): đếm lần bị từ chối vì thiếu quyền.
// Bước 38: `meta` ghi nguồn chạy và thời gian chạy tool (ms) cho trang Giám sát AI; không ghi kết quả tool.
export function withAudit(
  t: AgentTool,
  ctx: AgentContext,
  audit: AuditLogService,
  onDenied?: () => Promise<void>,
): AgentTool {
  return {
    ...t,
    handler: async (args, extra) => {
      // Bước 41: học sinh hỏi bài và khách trên website – không lưu nội dung câu hỏi (từ khoá tìm là một phần câu hỏi),
      // chỉ ghi độ dài tham số. Khách không có tài khoản (id rỗng) → userId null.
      const anonymous = ctx.source === 'study' || ctx.source === 'public';
      const entry = {
        userId: ctx.user.id || null,
        channel: ctx.channel,
        action: `agent:${t.name}`,
        params: anonymous ? { chars: JSON.stringify(args ?? {}).length } : args,
      };
      const started = Date.now();
      const meta = () => ({ source: ctx.source ?? 'chat', ms: Date.now() - started });
      // Bước 42: luồng chữ chạy chỉ nhận tên + nhãn tiếng Việt của tool; đề xuất mới (thẻ xác nhận/kế hoạch) phát ngay.
      ctx.toolsUsed?.push(t.name);
      ctx.emit?.({ type: 'tool', name: t.name, label: agentToolLabel(t.name) });
      const pendingBefore = ctx.pendingActions?.length ?? 0;
      try {
        const result = await t.handler(args, extra);
        await audit.record({ ...entry, ok: true, meta: meta() });
        for (const action of ctx.pendingActions?.slice(pendingBefore) ?? []) ctx.emit?.({ type: action.steps ? 'plan' : 'action', action });
        return result;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        // Bước 47: lượt bị từ chối vì thiếu quyền đánh dấu `meta.denied` (Giám sát AI đếm theo ngày, chỉ số lượng + tên tool).
        const denied = err instanceof ForbiddenException;
        await audit.record({ ...entry, ok: false, error, meta: { ...meta(), ...(denied ? { denied: true } : {}) } });
        if (denied) await onDenied?.();
        return errorResult(error);
      }
    },
  };
}
