import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PORTAL_COMMON_SLUGS, PORTAL_INFO, PORTALS } from '@pvh/shared';

// Bước 56: mọi mục menu có icon riêng (không rơi vào icon dự phòng), trong một cổng không hai mục cùng icon.
// Đọc thẳng tệp của web (API không import được mã web) như settings-layout.spec.ts.
const source = readFileSync(resolve(process.cwd(), '../web/src/features/auth/components/nav-icons.ts'), 'utf8');
const block = source.slice(source.indexOf('export const NAV_ICONS'), source.indexOf('};', source.indexOf('export const NAV_ICONS')));
const ICONS = new Map<string, string>();
for (const m of block.matchAll(/^\s*(?:"([^"]*)"|([a-z][a-z0-9]*)):\s*([A-Z][A-Za-z0-9]+)/gm)) ICONS.set(m[1] ?? m[2]!, m[3]!);

describe('icon menu (bước 56)', () => {
  it('đọc được bảng NAV_ICONS', () => {
    expect(ICONS.get('')).toBe('LayoutDashboard');
    expect(ICONS.size).toBeGreaterThan(40);
  });

  it.each(PORTALS)('cổng %s: mọi mục có icon riêng, không hai mục cùng icon', (portal) => {
    const icons = PORTAL_INFO[portal].nav.map((n) => {
      expect(ICONS.has(n.slug), `${portal}/${n.slug} chưa có icon trong NAV_ICONS`).toBe(true);
      return ICONS.get(n.slug)!;
    });
    expect(new Set(icons).size, `${portal}: hai mục dùng chung icon`).toBe(icons.length);
  });

  it('trang chung (tài khoản, đổi mật khẩu) có icon; Giám sát AI của Quản trị khác icon chat "Trợ lý AI"', () => {
    for (const slug of PORTAL_COMMON_SLUGS) expect(ICONS.has(slug), slug).toBe(true);
    expect(ICONS.get('giam-sat-ai')).not.toBe(ICONS.get('tro-ly-ai'));
  });
});
