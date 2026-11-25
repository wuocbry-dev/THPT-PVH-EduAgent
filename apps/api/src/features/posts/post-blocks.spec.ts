import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { POST_BLOCK_KEYS, POST_BLOCKS, POST_IMAGE_DEFAULT_LAYOUT, POST_IMAGE_LAYOUT_NAMES, POST_IMAGE_LAYOUTS, type MediaKind } from '@pvh/shared';
import { ALLOWED_TAGS, sanitizeContent } from '../../common/utils/sanitize-content.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { buildSystemPrompt } from '../agent/prompts/system-prompt.js';
import { POST_BLOCK_NAMES } from './post-blocks-prompt.js';
import { normalizePostHtml, type ResolvedMedia } from './post-content.js';

// Bước 30 – POST_BLOCKS (@pvh/shared) là nguồn duy nhất cho bộ lọc server, trình soạn web và AI Agent.
// Thêm khối mà thiếu một trong ba nơi thì test này đỏ (thanh công cụ web còn được kiểm bằng kiểu khi build).

const CDN = 'https://cdn.pvh.edu.vn';
const KEY = (n: number, ext: string) => `0b9c1d5e-1111-4222-8333-${String(n).padStart(12, '0')}.${ext}`;
const kindOfUrl = (url: string): MediaKind | null => {
  const m = /\.(png|mp4)$/.exec(url);
  return url.startsWith(`${CDN}/`) && m ? (m[1] === 'mp4' ? 'VIDEO' : 'IMAGE') : null;
};
// Media giả: id 15 là video, còn lại là ảnh.
const media = new Map<string, ResolvedMedia>(
  Array.from({ length: 30 }, (_, i) => {
    const id = String(i + 1);
    return [id, id === '15' ? { kind: 'VIDEO', url: `${CDN}/${KEY(i + 1, 'mp4')}` } : { kind: 'IMAGE', url: `${CDN}/${KEY(i + 1, 'png')}` }];
  }),
);
const save = (html: string) =>
  sanitizeContent(normalizePostHtml(html, { media, idOfKey: new Map(), keyFromUrl: () => null, title: 'Tiêu đề bài' }), kindOfUrl);
const tagsOf = (html: string) => [...new Set([...html.matchAll(/<([a-z][a-z0-9]*)\b/g)].map((m) => m[1]))];

describe('POST_BLOCKS – một nguồn cho bộ lọc, trình soạn web và AI', () => {
  it('mỗi khối có trong danh sách khoá và ngược lại', () => {
    expect(POST_BLOCKS.map((b) => b.key).sort()).toEqual([...POST_BLOCK_KEYS].sort());
  });

  it.each(POST_BLOCKS.map((b) => [b.key, b] as const))('bộ lọc giữ nguyên khối %s (thẻ, class, data-*)', (_key, block) => {
    const out = save(block.example);
    for (const tag of tagsOf(block.example)) {
      expect(ALLOWED_TAGS).toContain(tag);
      expect(out).toMatch(new RegExp(`<${tag}\\b`));
    }
    for (const [, cls] of block.example.matchAll(/class="([^"]+)"/g)) expect(out).toContain(`class="${cls}"`);
    for (const attr of ['data-media-id', 'data-youtube-id', 'data-layout', 'style']) {
      if (block.example.includes(`${attr}=`)) expect(out).toContain(`${attr}=`);
    }
  });

  it('system prompt và mô tả tool tạo/sửa bài nhắc đủ mọi khối, kèm HTML mẫu', () => {
    const user = { id: '1', fullName: 'Cô Lan', roles: ['TEACHER'], permissions: ['post:create'] } as unknown as AuthUser;
    const prompt = buildSystemPrompt({ user, channel: 'telegram' });
    for (const block of POST_BLOCKS) {
      expect(prompt).toContain(block.label);
      expect(prompt).toContain(block.example);
      expect(POST_BLOCK_NAMES).toContain(block.label);
    }
    expect(prompt).toContain('update_post_draft');
    expect(prompt).toMatch(/không bịa thông tin/i);
  });

  it('thanh công cụ của trình soạn web có nút cho mọi khối', () => {
    const file = resolve(import.meta.dirname, '../../../../web/src/features/posts/components/editor/editor-blocks.ts');
    const source = readFileSync(file, 'utf8');
    const body = source.slice(source.indexOf('export const EDITOR_BLOCKS'), source.indexOf('satisfies Record<PostBlockKey'));
    for (const key of POST_BLOCK_KEYS) expect(body).toMatch(new RegExp(`\\n  ${key}: `));
  });

  // Bước 50: kiểu ảnh mới (img-auto mặc định, img-side) có ở đủ 3 nơi.
  it('mọi kiểu ảnh (có img-auto, img-side) qua được bộ lọc, có trong prompt và trình soạn', () => {
    expect(POST_IMAGE_LAYOUTS).toEqual(expect.arrayContaining(['img-auto', 'img-side']));
    expect(POST_IMAGE_DEFAULT_LAYOUT).toBe('img-auto');
    const user = { id: '1', fullName: 'Cô Lan', roles: ['TEACHER'], permissions: ['post:create'] } as unknown as AuthUser;
    const prompt = buildSystemPrompt({ user, channel: 'telegram' });
    for (const layout of POST_IMAGE_LAYOUTS) {
      expect(save(`<figure class="img ${layout}"><img data-media-id="1" alt="Ảnh"></figure>`)).toContain(`class="img ${layout}"`);
      expect(prompt).toContain(layout);
      expect(POST_IMAGE_LAYOUT_NAMES[layout]).toBeTruthy();
    }
    expect(prompt).toContain('<figure class="img img-auto">');
    const source = readFileSync(resolve(import.meta.dirname, '../../../../web/src/features/posts/components/editor/extensions.ts'), 'utf8');
    expect(source).toContain('POST_IMAGE_LAYOUTS');
    expect(source).toContain('default: POST_IMAGE_DEFAULT_LAYOUT');
    const dialog = readFileSync(resolve(import.meta.dirname, '../../../../web/src/features/posts/components/editor/block-dialogs.tsx'), 'utf8');
    expect(dialog).toContain('POST_IMAGE_LAYOUTS.map');
  });

  it('trình soạn web có node đọc/xuất đúng khối ảnh, album, video, hộp nổi bật, YouTube', () => {
    const file = resolve(import.meta.dirname, '../../../../web/src/features/posts/components/editor/extensions.ts');
    const source = readFileSync(file, 'utf8');
    for (const selector of ['figure.img', 'figure.gallery', 'figure.video', 'aside.callout', 'div.embed-youtube']) {
      expect(source).toContain(`tag: "${selector}`);
    }
  });
});
