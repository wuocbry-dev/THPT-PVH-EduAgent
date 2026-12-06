// Bước 55 – xuất ảnh mẫu "Mừng dịp lễ" + hoạ tiết theo dịp để người dùng duyệt (không nằm trong pnpm test).
//   pnpm --filter api social:occasion-samples [thư-mục-đích]   (mặc định: ../../docs/design-system/social/occasions)
// Mỗi hoạ tiết ít nhất một ảnh; Tết, 20/11, Trung thu, 2/9, 27/7 có cả bản có ảnh thật và không ảnh; một bản chữ dài nhất
// được phép; ảnh thật sáng và tối. Ảnh "thật" là ảnh giả dựng bằng canvas (máy dev không có ảnh của trường).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import {
  builtinOccasion,
  lunarLabel,
  lunarOccasionDate,
  OCCASION_TONE_NAMES,
  type OccasionTone,
  SOCIAL_CARD_FIELD_LIMITS,
  SOCIAL_MOTIF_INFO,
  SOCIAL_MOTIFS,
  type SocialMotif,
  solarToLunar,
  VN_OCCASIONS,
} from '@pvh/shared';
import { readImageSize } from '../src/common/utils/image-dimensions.js';
import { apiPackageRoot, renderCard, type RenderCardInput } from '../src/features/social/cards/render-card.js';

const out = resolve(process.argv[2] ?? join(apiPackageRoot(), '..', '..', 'docs', 'design-system', 'social', 'occasions'));
mkdirSync(out, { recursive: true });

const exact = (text: string, max: number) => {
  if ([...text].length > max) throw new Error(`Mẫu chữ dài quá giới hạn ${max} (${[...text].length}): ${text}`);
  return text;
};
const dmy = (iso: string) => iso.split('-').reverse().join('/');
const lunarOf = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return lunarLabel(solarToLunar(y, m, d));
};

function fakePhoto(w: number, h: number, tone: 'light' | 'dark'): Buffer {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, tone === 'light' ? '#dff1ff' : '#0b1220');
  sky.addColorStop(1, tone === 'light' ? '#fdfaf0' : '#2a2f3a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const ground = h * 0.72;
  ctx.fillStyle = tone === 'light' ? '#f3f0e6' : '#1b1f27';
  ctx.fillRect(0, ground, w, h - ground);
  ctx.fillStyle = tone === 'light' ? '#f7f7f7' : '#3a3f4b';
  ctx.fillRect(w * 0.12, h * 0.32, w * 0.76, ground - h * 0.32);
  ctx.fillStyle = tone === 'light' ? '#e6b54a' : '#8a6a20';
  for (let i = 0; i < 4; i++) for (let j = 0; j < 8; j++) ctx.fillRect(w * 0.15 + j * w * 0.09, h * 0.36 + (i * (ground - h * 0.36)) / 4.2, w * 0.05, (ground - h * 0.36) / 7);
  ctx.fillStyle = tone === 'light' ? '#5aa469' : '#1f3b2a';
  for (let k = 0; k < 6; k++) {
    ctx.beginPath();
    ctx.arc(w * (0.05 + k * 0.18), ground - h * 0.03, w * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }
  return c.toBuffer('image/jpeg', 85);
}
const photos = { sang: fakePhoto(1600, 1000, 'light'), toi: fakePhoto(1600, 1000, 'dark') };

// Ngày thật của lần xảy ra kế tiếp (từ năm 2027) cho dịp có sẵn.
const occ = (key: string, year = 2027) => {
  const o = builtinOccasion(key)!;
  const iso = o.calendar === 'solar' ? `${year}-${String(o.month).padStart(2, '0')}-${String(o.day).padStart(2, '0')}` : lunarOccasionDate(year, o.month!, o.day!);
  return { name: o.name, tone: o.tone, motif: o.motif, dateLabel: dmy(iso), lunarLabel: o.calendar === 'solar' ? undefined : lunarOf(iso) };
};

type Sample = {
  file: string;
  template: 'occasion' | 'notice';
  occasion: string; // tên dịp (cho bảng)
  motif: SocialMotif;
  tone: OccasionTone;
  fields: RenderCardInput['fields'];
  photo: keyof typeof photos | null;
  note: string;
};

const s = (file: string, key: string, headline: string, photo: Sample['photo'], note: string, extra: Partial<RenderCardInput['fields']> = {}): Sample => {
  const o = occ(key);
  return {
    file,
    template: 'occasion',
    occasion: o.name,
    motif: o.motif,
    tone: o.tone,
    fields: { occasion: o.name, headline, dateLabel: o.dateLabel, lunarLabel: o.lunarLabel, ...extra },
    photo,
    note,
  };
};

const custom = (file: string, motif: SocialMotif, name: string, headline: string, dateLabel: string, note: string, photo: Sample['photo'] = null): Sample => ({
  file,
  template: 'occasion',
  occasion: `${name} (dịp riêng của trường)`,
  motif,
  tone: 'celebrate',
  fields: { occasion: name, headline, dateLabel },
  photo,
  note,
});

const LONG_OCCASION = exact('Kỷ niệm lần thứ 83 Ngày thành lập Quân đội nhân dân Việt Nam', SOCIAL_CARD_FIELD_LIMITS.occasion);
const LONG_HEADLINE = exact('Tri ân các thế hệ cha anh đã chiến đấu, hy sinh vì độc lập của Tổ quốc', SOCIAL_CARD_FIELD_LIMITS.headline);
const LONG_SUBLINE = exact(
  'Thầy cô và học sinh Trường THPT Phan Văn Hớn kính chúc sức khoẻ các cựu chiến binh, các chú bộ đội đang làm nhiệm vụ xa.',
  SOCIAL_CARD_FIELD_LIMITS.subline,
);

const samples: Sample[] = [
  s('tet-khong-anh', 'lunar_new_year', 'Chúc mừng năm mới – An khang, thịnh vượng', null, 'không ảnh'),
  s('tet-anh-sang', 'lunar_new_year', 'Chúc mừng năm mới – An khang, thịnh vượng', 'sang', 'ảnh thật sáng'),
  s('trung-thu-khong-anh', 'mid_autumn', 'Trăng rằm sáng tỏ, tuổi thơ rộn ràng', null, 'không ảnh'),
  s('trung-thu-anh-toi', 'mid_autumn', 'Trăng rằm sáng tỏ, tuổi thơ rộn ràng', 'toi', 'ảnh thật tối'),
  s('20-11-khong-anh', 'teachers_day', 'Tri ân thầy cô – những người thắp sáng ước mơ', null, 'không ảnh'),
  s('20-11-anh-toi', 'teachers_day', 'Tri ân thầy cô – những người thắp sáng ước mơ', 'toi', 'ảnh thật tối'),
  s('2-9-khong-anh', 'national_day', 'Tự hào 82 năm Quốc khánh nước Việt Nam', null, 'không ảnh'),
  s('2-9-anh-sang', 'national_day', 'Tự hào 82 năm Quốc khánh nước Việt Nam', 'sang', 'ảnh thật sáng'),
  s('27-7-khong-anh', 'war_invalids_martyrs', 'Đời đời nhớ ơn các anh hùng liệt sĩ', null, 'không ảnh, trang trọng'),
  s('27-7-anh-toi', 'war_invalids_martyrs', 'Đời đời nhớ ơn các anh hùng liệt sĩ', 'toi', 'ảnh thật tối, trang trọng'),
  s('gio-to-khong-anh', 'hung_kings', 'Dù ai đi ngược về xuôi, nhớ ngày Giỗ Tổ mùng mười tháng ba', null, 'không ảnh, trang trọng'),
  s('khai-giang-khong-anh', 'school_opening', 'Chào năm học mới – vững bước tương lai', null, 'không ảnh (ngày theo thông lệ 5/9)'),
  s('khai-giang-anh-sang', 'school_opening', 'Chào năm học mới – vững bước tương lai', 'sang', 'ảnh thật sáng'),
  s('20-10-khong-anh', 'vietnam_womens_day', 'Tôn vinh những người phụ nữ của Phan Văn Hớn', null, 'không ảnh'),
  s('26-3-khong-anh', 'youth_union_day', 'Tuổi trẻ Phan Văn Hớn – xung kích, sáng tạo', null, 'không ảnh'),
  s('1-6-khong-anh', 'childrens_day', 'Vui hết mình, lớn lên thật khoẻ', null, 'không ảnh (dịp mặc định tắt)'),
  s('tet-duong-lich-khong-anh', 'new_year', 'Chúc mừng năm mới 2027', null, 'không ảnh (hoạ tiết chung)'),
  custom('tot-nghiep-khong-anh', 'graduation', 'Kỳ thi tốt nghiệp THPT 2027', 'Bình tĩnh, tự tin – chúc các em đạt kết quả cao', '11/06/2027', 'dịp riêng một lần'),
  custom('doc-sach-khong-anh', 'book', 'Ngày hội đọc sách của trường', 'Mỗi ngày một trang sách hay', '21/04/2027', 'dịp riêng lặp hằng năm'),
  {
    ...s('chu-dai-nhat', 'army_day', LONG_HEADLINE, null, 'tên dịp, lời chúc, dòng phụ dài nhất được phép'),
    fields: { occasion: LONG_OCCASION, headline: LONG_HEADLINE, subline: LONG_SUBLINE, dateLabel: occ('army_day').dateLabel },
  },
  {
    ...s('chu-dai-nhat-anh-sang', 'army_day', LONG_HEADLINE, 'sang', 'chữ dài nhất + ảnh thật sáng'),
    fields: { occasion: LONG_OCCASION, headline: LONG_HEADLINE, subline: LONG_SUBLINE, dateLabel: occ('army_day').dateLabel },
  },
  {
    file: 'notice-goc-20-11',
    template: 'notice',
    occasion: 'Ngày Nhà giáo Việt Nam',
    motif: 'teacher',
    tone: 'celebrate',
    fields: { badge: 'Lịch', headline: 'Lễ kỷ niệm Ngày Nhà giáo Việt Nam 20/11', subline: 'Sân trường, 7 giờ sáng', dateLabel: '20/11/2027' },
    photo: null,
    note: 'mẫu Thông báo cũ + hoạ tiết nhỏ ở góc',
  },
];

// Mỗi hoạ tiết phải có ít nhất một ảnh.
const used = new Set(samples.map((x) => x.motif));
const missing = SOCIAL_MOTIFS.filter((m) => !used.has(m));
if (missing.length) throw new Error(`Thiếu ảnh mẫu cho hoạ tiết: ${missing.join(', ')}`);

const rows: string[] = [];
for (const x of samples) {
  const started = Date.now();
  const image = await renderCard({
    template: x.template,
    fields: x.fields,
    photo: x.photo ? photos[x.photo] : null,
    schoolName: 'Trường THPT Phan Văn Hớn',
    motif: x.motif,
    solemn: x.tone === 'solemn',
  });
  const size = readImageSize(image);
  writeFileSync(join(out, `${x.file}.jpg`), image);
  rows.push(
    `| [${x.file}.jpg](${x.file}.jpg) | ${SOCIAL_MOTIF_INFO[x.motif].name} (\`${x.motif}\`) | ${x.occasion} | ${x.photo ? (x.photo === 'sang' ? 'có ảnh (sáng)' : 'có ảnh (tối)') : 'không ảnh'} | ${OCCASION_TONE_NAMES[x.tone]} | ${x.note} · ${size?.width} × ${size?.height}, ${Math.round(image.length / 1024)} KB, ${Date.now() - started} ms |`,
  );
  console.log(`${x.file}.jpg  ${size?.width}x${size?.height}  ${Math.round(image.length / 1024)} KB`);
}

const motifRows = SOCIAL_MOTIFS.map((m) => {
  const list = VN_OCCASIONS.filter((o) => o.motif === m).map((o) => `${o.name}${o.defaultOn ? '' : ' (mặc định tắt)'}${o.tone === 'solemn' ? ' – trang trọng' : ''}`);
  return `| \`${m}\` | ${SOCIAL_MOTIF_INFO[m].name} | ${SOCIAL_MOTIF_INFO[m].description} | ${list.join('; ') || '(dịp riêng của trường)'} | ${SOCIAL_MOTIF_INFO[m].solemn ? 'có' : 'không'} |`;
});

writeFileSync(
  join(out, 'README.md'),
  `# Ảnh mẫu "Mừng dịp lễ" và hoạ tiết theo dịp (bước 55)

1080 × 1350 (4:5), JPEG 90, font Be Vietnam Pro. Hoạ tiết là hình phẳng tự vẽ bằng canvas (\`apps/api/src/features/social/cards/card-motifs.ts\`), không clip art, không tài nguyên ngoài. Ảnh "thật" là ảnh giả dựng bằng canvas.

## Hoạ tiết – dùng cho dịp nào

| Khoá | Hoạ tiết | Hình vẽ | Dịp có sẵn dùng hoạ tiết này | Dùng cho dịp trang trọng |
|---|---|---|---|---|
${motifRows.join('\n')}

## Ảnh mẫu

| Tệp | Hoạ tiết | Dịp | Có ảnh / không ảnh | Tone | Ghi chú |
|---|---|---|---|---|---|
${rows.join('\n')}

## Ghi chú thiết kế

- Tra skill ui-ux-pro-max: phong cách "Flat Design" (2D, hình đơn giản, 4–6 màu đặc mỗi hoạ tiết); chữ tách khỏi vùng hoạ tiết (không đặt chữ đè lên hình); tương phản chữ ≥ 4,5:1. Không có bảng màu "tưởng niệm" trong cơ sở dữ liệu của skill → dịp trang trọng dùng gam trầm tự chọn (nền xám than #1F2A37 → #111827, chữ #F3F4F6, tên dịp vàng nhạt #D9C79A), không màu rực, không emoji.
- Quốc kỳ: vẽ phẳng, tỉ lệ 2:3, sao vàng năm cánh, bán kính đường tròn ngoại tiếp sao = 1/5 chiều dài cờ, tâm sao ở tâm cờ, một cánh hướng lên; đỏ #DA251D, vàng #FFFF00. Nguồn quy định ghi trong chú thích code. Không đặt chữ hay hoạ tiết khác lên cờ.
- Dịp trang trọng (27/7, Giỗ Tổ, 19/5) luôn dùng biến thể trang nhã (nền trầm, chữ đậm vừa), kể cả khi người dùng chọn hoạ tiết khác.
`,
);
console.log(`Đã ghi ${samples.length} ảnh vào ${out}`);
