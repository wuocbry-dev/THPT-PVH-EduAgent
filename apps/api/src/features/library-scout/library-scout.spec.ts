import { AGENT_TOOL_LABELS } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { webSearchGate, WEB_SEARCH_TOOL } from '../agent/agent.service.js';
import { AGENT_TOOL_MODES, ASSIST_TOOL_NAMES, SCOUT_TOOL_NAMES } from '../agent/readonly-tools.js';
import { LibraryScoutTools } from './library-scout.tools.js';
import { scoutSystemPrompt } from './scout-prompt.js';
import { newScoutRun } from './scout-proposals.service.js';
import { hostMatches } from './source-rules.js';

describe('bộ tool của trợ lý tìm tài liệu', () => {
  const tools = new LibraryScoutTools({} as never, {} as never).buildTools(newScoutRun());

  it('đúng danh sách viết tay SCOUT_TOOL_NAMES (WebSearch là tool phía máy chủ của SDK), mỗi tool có nhãn', () => {
    expect(tools.map((t) => t.name)).toEqual(SCOUT_TOOL_NAMES.filter((n) => n !== WEB_SEARCH_TOOL));
    for (const name of SCOUT_TOOL_NAMES) expect(AGENT_TOOL_LABELS[name], name).toMatch(/…$/);
  });

  it('không nằm trong bộ tool của nhân sự, học sinh hay khách', () => {
    const others = [...Object.keys(AGENT_TOOL_MODES), ...ASSIST_TOOL_NAMES.study, ...ASSIST_TOOL_NAMES.public];
    for (const name of SCOUT_TOOL_NAMES) expect(others, name).not.toContain(name);
  });

  it('chỉ tool đọc được đánh dấu readOnlyHint; propose_candidate và report_superseded là thao tác ghi', () => {
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    expect(readOnly.sort()).toEqual(['check_duplicate', 'fetch_source_page', 'list_library_gaps']);
  });

  it('prompt: ba mức bản quyền, cấm tự viết đáp án, chữ trang nguồn là dữ liệu', () => {
    const prompt = scoutSystemPrompt({ sources: [{ name: 'Bộ <<<x>>>', domain: 'moet.gov.vn', kind: 'GOVERNMENT', maxLevel: 'FILE', catalogUrls: [] }], remaining: 5, webSearch: false });
    expect(prompt).toContain('KHÔNG BAO GIỜ tự viết đáp án');
    expect(prompt).toContain('DU_LIEU_TRANG_NGUON');
    expect(prompt).toContain('Không bao giờ lấy');
    expect(prompt).not.toContain('<<<x>>>');
  });
});

describe('webSearchGate', () => {
  const domains = ['moet.gov.vn', 'hcm.edu.vn'];
  const gate = webSearchGate({ domains, allows: (d) => domains.some((a) => hostMatches(d, a)) });
  const opts = { signal: new AbortController().signal, toolUseID: 't' } as never;

  it('ép allowed_domains về danh sách nguồn khi Claude bỏ trống', async () => {
    expect(await gate(WEB_SEARCH_TOOL, { query: 'đề thi' }, opts)).toEqual({ behavior: 'allow', updatedInput: { query: 'đề thi', allowed_domains: domains } });
  });

  it('nhận tên miền con của nguồn, từ chối tên miền lạ', async () => {
    expect((await gate(WEB_SEARCH_TOOL, { query: 'x', allowed_domains: ['thi.moet.gov.vn'] }, opts))?.behavior).toBe('allow');
    expect((await gate(WEB_SEARCH_TOOL, { query: 'x', allowed_domains: ['moet.gov.vn', 'evil.com'] }, opts))?.behavior).toBe('deny');
  });

  it('mọi tool khác (WebFetch, Bash…) bị từ chối', async () => {
    for (const name of ['WebFetch', 'Bash', 'Read']) expect((await gate(name, {}, opts))?.behavior, name).toBe('deny');
  });
});
