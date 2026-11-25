// Cách xếp trang Cấu hình (apps/web, features/settings/lib/settings-layout.ts): không khoá nào bị sót hay hiện hai lần.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SETTING_KEYS, SETTING_META } from '@pvh/shared';

interface Group {
  id: string;
  keys: string[];
  summary: (v: (key: string) => string) => string;
}
interface Tab {
  id: string;
  label: string;
  main: (string | string[])[];
  groups: Group[];
}
interface Layout {
  SETTINGS_TABS: Tab[];
  MERGED_KEYS: Record<string, string>;
  DEPENDS_ON: Record<string, string>;
  VISIBLE_NOTES: Record<string, string>;
  tabKeys: (tab: Tab) => string[];
  tabsFor: (keys: readonly string[]) => Tab[];
  locate: (tabs: Tab[], key: string) => { tabId: string; groupId: string | null } | null;
  searchKeys: (tabs: Tab[], query: string, textOf: (key: string) => string) => { title: string; keys: string[] }[];
  offsetsText: (value: string) => string;
}
let layout: Layout;
beforeAll(async () => {
  const file = resolve(import.meta.dirname, '../../web/src/features/settings/lib/settings-layout.ts');
  layout = (await import(pathToFileURL(file).href)) as Layout;
});

// Khoá JSON chỉnh ở trang riêng (khung tiết, công thức điểm, xếp loại).
const visible = SETTING_KEYS.filter((k) => SETTING_META[k].input !== 'json');

describe('cách xếp trang Cấu hình', () => {
  it('mỗi khoá nằm đúng một chỗ (hoặc gộp trong ô khác), không có khoá lạ', () => {
    const placed = layout.SETTINGS_TABS.flatMap(layout.tabKeys);
    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed, ...Object.keys(layout.MERGED_KEYS)].sort((a, b) => a.localeCompare(b))).toEqual([...visible].sort((a, b) => a.localeCompare(b)));
    for (const target of Object.values(layout.MERGED_KEYS)) expect(placed).toContain(target);
    const ids = [...layout.SETTINGS_TABS.map((t) => t.id), ...layout.SETTINGS_TABS.flatMap((t) => t.groups.map((g) => g.id))];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('khoá mới chưa xếp chỗ vẫn hiện ở nhóm Khác của mục Hệ thống', () => {
    expect(layout.tabsFor(visible)).toBe(layout.SETTINGS_TABS);
    const tabs = layout.tabsFor([...visible, 'moi.khoa_chua_xep']);
    expect(layout.locate(tabs, 'moi.khoa_chua_xep')).toEqual({ tabId: 'he-thong', groupId: 'khac' });
  });

  it('ô phụ thuộc luôn trỏ tới một công tắc có thật', () => {
    for (const [key, on] of Object.entries(layout.DEPENDS_ON)) {
      expect(visible).toContain(key);
      expect(SETTING_META[on as keyof typeof SETTING_META]?.input).toBe('toggle');
    }
    for (const key of Object.keys(layout.VISIBLE_NOTES)) expect(visible).toContain(key);
  });

  it('tìm đúng mục và nhóm chứa ô lỗi, kể cả khoá gộp', () => {
    const tabs = layout.SETTINGS_TABS;
    expect(layout.locate(tabs, 'retention.audit_days')).toEqual({ tabId: 'he-thong', groupId: 'luu-giu' });
    expect(layout.locate(tabs, 'mail.daily_max')).toEqual({ tabId: 'thong-bao', groupId: 'gioi-han-email' });
    expect(layout.locate(tabs, 'site.hero_video_id')).toEqual({ tabId: 'trang-chu', groupId: null });
  });

  it('tìm kiếm không dấu, khớp mọi từ, trong nhãn + mô tả + tên nhóm', () => {
    const textOf = (k: string) => {
      const m = SETTING_META[k as keyof typeof SETTING_META];
      return m ? `${m.label} ${m.description}` : '';
    };
    const find = (q: string) => layout.searchKeys(layout.SETTINGS_TABS, q, textOf).flatMap((r) => r.keys);
    expect(find('gio sao luu')).toContain('backup.time');
    expect(find('yên lặng')).toEqual(expect.arrayContaining(['notify.quiet_start', 'notify.quiet_end']));
    expect(find('video banner')).toContain('site.hero_kind');
    expect(find('khongcotunay')).toEqual([]);
    expect(find('  ')).toEqual([]);
  });

  it('dòng tóm tắt của mọi nhóm dựng được từ giá trị mặc định', () => {
    const v = (k: string) => SETTING_META[k as keyof typeof SETTING_META]?.defaultValue ?? '';
    for (const g of layout.SETTINGS_TABS.flatMap((t) => t.groups)) expect(g.summary(v).trim(), g.id).not.toBe('');
    expect(layout.offsetsText('1440,60')).toBe('nhắc trước 1 ngày, 1 giờ');
    expect(layout.offsetsText('')).toBe('không nhắc sự kiện');
  });
});
