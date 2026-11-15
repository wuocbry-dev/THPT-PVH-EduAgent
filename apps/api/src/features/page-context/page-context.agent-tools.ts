import { Injectable } from '@nestjs/common';
import type { AgentContext, AgentToolProvider } from '../agent/agent-tool.js';
import { PageContextService, pageTool } from './page-context.service.js';

// Bước 42: tool get_current_page của Trợ lý AI nhân sự (chỉ đọc). Luôn có trong bộ tool; lượt không có ngữ cảnh trang thì
// tool trả "không ở trang cụ thể nào".
@Injectable()
export class PageContextAgentTools implements AgentToolProvider {
  constructor(private readonly pages: PageContextService) {}

  buildTools(ctx: AgentContext) {
    return [pageTool(() => this.pages.read(ctx.user, ctx.page))];
  }
}
