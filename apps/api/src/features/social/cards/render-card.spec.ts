import { SOCIAL_CARD_FIELD_LIMITS, SOCIAL_CARD_SIZE, SOCIAL_CARD_TEMPLATES, SOCIAL_MOTIFS } from '@pvh/shared';
import { createCanvas } from '@napi-rs/canvas';
import { existsSync, readFileSync } from 'node:fs';
import { readImageSize } from '../../../common/utils/image-dimensions.js';
import { MOTIF_KEYS } from './card-motifs.js';
import { CardRenderError, fontPaths, renderCard } from './render-card.js';

const LONG = 'Lễ kỷ niệm ngày Nhà giáo Việt Nam 20/11, tuyên dương học sinh xuất sắc';
const photo = (w: number, h: number, color: string) => {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  return c.toBuffer('image/jpeg', 80);
};

describe('renderCard trong worker (bước 54)', () => {
  it('font Be Vietnam Pro có đủ 4 tệp TTF thật ở apps/api/assets/fonts (tìm theo gốc gói)', () => {
    for (const path of fontPaths()) {
      expect(existsSync(path), path).toBe(true);
      expect(readFileSync(path).subarray(0, 4).toString('hex')).toBe('00010000');
    }
  });

  it.each(SOCIAL_CARD_TEMPLATES)('mẫu %s vẽ được chữ tiếng Việt dài và ngắn, ảnh ngang/dọc → JPEG 1080 × 1350', async (template) => {
    for (const [headline, img] of [
      [LONG, photo(1600, 1000, '#f5f5f5')],
      ['Ước mơ, Hướng nghiệp', photo(900, 1400, '#202020')],
    ] as const) {
      const out = await renderCard({
        template,
        fields: { badge: 'Tin tức', headline, subline: 'Phan Văn Hớn', dateLabel: '20/11/2026', bigNumber: '1.215', bigLabel: 'chỉ tiêu', source: 'Tục ngữ' },
        photo: img,
        schoolName: 'Trường THPT Phan Văn Hớn',
      });
      expect(out.subarray(0, 3).toString('hex')).toBe('ffd8ff');
      expect(readImageSize(out)).toEqual({ width: SOCIAL_CARD_SIZE.width, height: SOCIAL_CARD_SIZE.height });
    }
  }, 30_000);

  it('quá hạn thời gian → lỗi rõ ràng; tiêu đề không vừa → câu tiếng Việt', async () => {
    await expect(renderCard({ template: 'notice', fields: { headline: 'Ngắn' }, photo: null, schoolName: 'PVH' }, { timeoutMs: 1 })).rejects.toThrow(/quá thời gian/);
    await expect(
      renderCard({ template: 'notice', fields: { headline: 'Từdàikhôngthểngắtđượcvìkhôngcódấucáchnàocảvàcứthếtiếptụcmãimãimãimãimãimãimãi'.repeat(3) }, photo: null, schoolName: 'PVH' }),
    ).rejects.toBeInstanceOf(CardRenderError);
  }, 30_000);

  it('bước 55: hoạ tiết vẽ được khớp đúng danh sách SOCIAL_MOTIFS', () => {
    expect([...MOTIF_KEYS].sort()).toEqual([...SOCIAL_MOTIFS].sort());
  });

  it.each(SOCIAL_MOTIFS)('bước 55: mẫu "Mừng dịp lễ" với hoạ tiết %s – không ảnh, có ảnh, trang trọng, chữ dài nhất → 1080 × 1350', async (motif) => {
    const longest = {
      occasion: 'Kỷ niệm lần thứ 83 Ngày thành lập Quân đội nhân dân Việt Nam',
      headline: 'Tri ân các thế hệ cha anh đã chiến đấu, hy sinh vì độc lập của Tổ quốc',
      subline: 'Thầy cô và học sinh Trường THPT Phan Văn Hớn kính chúc sức khoẻ các cựu chiến binh, các chú bộ đội đang làm nhiệm vụ xa.',
      dateLabel: '22/12/2027',
      lunarLabel: '15/8 âm lịch',
    };
    expect(Array.from(longest.occasion).length).toBe(SOCIAL_CARD_FIELD_LIMITS.occasion);
    for (const [img, solemn] of [[null, false], [photo(1600, 1000, '#f5f5f5'), false], [photo(900, 1400, '#202020'), true]] as const) {
      const out = await renderCard({ template: 'occasion', fields: longest, photo: img, schoolName: 'Trường THPT Phan Văn Hớn', motif, solemn });
      expect(readImageSize(out)).toEqual({ width: SOCIAL_CARD_SIZE.width, height: SOCIAL_CARD_SIZE.height });
    }
    const corner = await renderCard({ template: 'notice', fields: { headline: 'Lịch', dateLabel: '20/11/2027' }, photo: null, schoolName: 'PVH', motif });
    expect(readImageSize(corner)).toEqual({ width: SOCIAL_CARD_SIZE.width, height: SOCIAL_CARD_SIZE.height });
  }, 60_000);

  it('bước 55: khoá hoạ tiết lạ → vẽ hoạ tiết chung, không lỗi', async () => {
    const out = await renderCard({ template: 'occasion', fields: { headline: 'Chúc mừng' }, photo: null, schoolName: 'PVH', motif: 'khong-co' });
    expect(out.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  }, 30_000);
});
