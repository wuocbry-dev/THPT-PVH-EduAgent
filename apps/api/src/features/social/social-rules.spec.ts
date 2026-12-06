import { BRAND_COLORS, BRAND_CSS_VARS, canvasColor } from '@pvh/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiPackageRoot } from './cards/render-card.js';
import { classifyGraphError, classifyNetworkError } from './channels/social-channel.js';
import { decryptToken, encryptToken, parseTokenKey } from './social-crypto.js';

describe('mạng xã hội – hàm thuần (bước 54)', () => {
  it('BRAND_COLORS khớp token cùng tên trong :root của globals.css (đổi màu web mà quên ở đây thì đỏ)', () => {
    const css = readFileSync(join(apiPackageRoot(), '..', 'web', 'src', 'app', 'globals.css'), 'utf8');
    const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
    for (const [key, cssVar] of Object.entries(BRAND_CSS_VARS)) {
      const m = new RegExp(`${cssVar}:\\s*([^;]+);`).exec(root);
      expect(m?.[1]?.trim(), cssVar).toBe(BRAND_COLORS[key as keyof typeof BRAND_COLORS]);
    }
    expect(canvasColor('rgb(3 105 161 / 0.05)')).toBe('rgba(3, 105, 161, 0.05)');
    expect(canvasColor('#0c3b5e', 0.5)).toBe('rgba(12, 59, 94, 0.5)');
  });

  it('mã hoá mã truy cập: giải mã đúng khoá, sai khoá/bị sửa → lỗi; bản mã không chứa mã gốc', () => {
    const key = parseTokenKey(Buffer.alloc(32, 1).toString('base64'));
    const enc = encryptToken('EAAB-secret-token-123', key);
    expect(enc.includes(Buffer.from('secret'))).toBe(false);
    expect(decryptToken(enc, key)).toBe('EAAB-secret-token-123');
    expect(() => decryptToken(enc, parseTokenKey(Buffer.alloc(32, 2).toString('base64')))).toThrow(/Không giải mã/);
    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => decryptToken(tampered, key)).toThrow(/Không giải mã/);
    expect(() => parseTokenKey('ngắn')).toThrow();
  });

  it('phân loại lỗi Graph API: mã hỏng/thiếu quyền, giới hạn tần suất/tạm thời, còn lại; lỗi mạng trước/sau khi gửi', () => {
    expect(classifyGraphError({ code: 190 }, 400)).toBe('auth');
    expect(classifyGraphError({ code: 102 }, 400)).toBe('auth');
    expect(classifyGraphError({ code: 200 }, 403)).toBe('auth');
    expect(classifyGraphError({ code: 10 }, 403)).toBe('auth');
    expect(classifyGraphError({ code: 4 }, 400)).toBe('retry');
    expect(classifyGraphError({ code: 32 }, 400)).toBe('retry');
    expect(classifyGraphError({ code: 100, is_transient: true }, 400)).toBe('retry');
    expect(classifyGraphError(null, 503)).toBe('retry');
    expect(classifyGraphError({ code: 100 }, 400)).toBe('invalid');
    expect(classifyNetworkError({ cause: { code: 'ECONNREFUSED' } }, false)).toBe('retry');
    expect(classifyNetworkError(new DOMException('timeout', 'TimeoutError'), false)).toBe('uncertain');
    expect(classifyNetworkError({ cause: { code: 'ECONNREFUSED' } }, true)).toBe('uncertain');
  });
});
