// Bước 54 – xuất ảnh mẫu mạng xã hội để duyệt mẫu (không nằm trong pnpm test).
//   pnpm --filter api social:samples [thư-mục-đích]   (mặc định: ../../docs/design-system/social)
// Dùng chữ dài nhất được phép (nhiều dấu tiếng Việt) và chữ ngắn; mẫu có ảnh xuất cả ảnh sáng/tối, ngang/dọc. Ảnh "thật" ở đây
// là ảnh giả dựng bằng canvas (máy dev không có ảnh của trường), chỉ để kiểm chữ còn đọc được trên nền sáng/tối.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { SOCIAL_CARD_FIELD_LIMITS, SOCIAL_CARD_SIZE, SOCIAL_CARD_TEMPLATE_INFO, type SocialCardTemplate } from '@pvh/shared';
import { readImageSize } from '../src/common/utils/image-dimensions.js';
import { apiPackageRoot, renderCard, type RenderCardInput } from '../src/features/social/cards/render-card.js';

const out = resolve(process.argv[2] ?? join(apiPackageRoot(), '..', '..', 'docs', 'design-system', 'social'));
mkdirSync(out, { recursive: true });

const exact = (text: string, max: number) => {
  if ([...text].length > max) throw new Error(`Mẫu chữ dài quá giới hạn ${max}: ${text}`);
  return text;
};
// Tiêu đề dài nhất được phép (70 ký tự), nhiều dấu.
const LONG = {
  badge: exact('TUYÊN DƯƠNG HỌC SINH', SOCIAL_CARD_FIELD_LIMITS.badge),
  headline: exact('Lễ kỷ niệm ngày Nhà giáo Việt Nam 20/11, tuyên dương học sinh xuất sắc', SOCIAL_CARD_FIELD_LIMITS.headline), // đúng 70 ký tự
  subline: exact(
    'Ước mơ, Hướng nghiệp, Phan Văn Hớn: thầy cô, học sinh nhìn lại năm học nhiều cố gắng, chúc mừng các em đạt giải cao kỳ',
    SOCIAL_CARD_FIELD_LIMITS.subline,
  ),
  dateLabel: '20/11/2026',
  bigNumber: exact('1.215', SOCIAL_CARD_FIELD_LIMITS.bigNumber),
  bigLabel: exact('chỉ tiêu lớp 10 năm học 2027–2028', SOCIAL_CARD_FIELD_LIMITS.bigLabel),
  source: exact('Theo sách Ngữ văn 11, Kết nối tri thức với cuộc sống', SOCIAL_CARD_FIELD_LIMITS.source),
};
const SHORT = { badge: 'Tin tức', headline: 'Hội thao chào mừng 20/11', subline: 'Sân trường, sáng thứ Bảy', dateLabel: '23/11/2026', bigNumber: '12', bigLabel: 'lớp 10 năm nay', source: 'Hồ Chí Minh' };
const LEARNING_LONG = { ...LONG, badge: 'Góc học tập', headline: exact('Học, học nữa, học mãi – mỗi ngày tiến bộ một chút là đủ để đi rất xa', SOCIAL_CARD_FIELD_LIMITS.headline) };

// Ảnh giả: trời + toà nhà + cây; sáng (ban ngày) hoặc tối (buổi tối).
function fakePhoto(w: number, h: number, tone: 'light' | 'dark'): Buffer {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  if (tone === 'light') {
    sky.addColorStop(0, '#dff1ff');
    sky.addColorStop(1, '#fdfaf0');
  } else {
    sky.addColorStop(0, '#0b1220');
    sky.addColorStop(1, '#2a2f3a');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const ground = h * 0.72;
  ctx.fillStyle = tone === 'light' ? '#f3f0e6' : '#1b1f27';
  ctx.fillRect(0, ground, w, h - ground);
  // toà nhà nhiều tầng
  ctx.fillStyle = tone === 'light' ? '#f7f7f7' : '#3a3f4b';
  ctx.fillRect(w * 0.12, h * 0.32, w * 0.76, ground - h * 0.32);
  ctx.fillStyle = tone === 'light' ? '#e6b54a' : '#8a6a20';
  for (let i = 0; i < 4; i++) for (let j = 0; j < 8; j++) ctx.fillRect(w * 0.15 + j * w * 0.09, h * 0.36 + i * (ground - h * 0.36) / 4.2, w * 0.05, (ground - h * 0.36) / 7);
  // cây
  ctx.fillStyle = tone === 'light' ? '#5aa469' : '#1f3b2a';
  for (let k = 0; k < 6; k++) {
    ctx.beginPath();
    ctx.arc(w * (0.05 + k * 0.18), ground - h * 0.03, w * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }
  return c.toBuffer('image/jpeg', 85);
}

const photos = {
  'ngang-sang': fakePhoto(1600, 1000, 'light'),
  'ngang-toi': fakePhoto(1600, 1000, 'dark'),
  'doc-sang': fakePhoto(900, 1400, 'light'),
  'doc-toi': fakePhoto(900, 1400, 'dark'),
};

type Sample = { file: string; template: SocialCardTemplate; fields: RenderCardInput['fields']; photo: keyof typeof photos | null; note: string };
const samples: Sample[] = [
  { file: 'news-dai-ngang-sang', template: 'news', fields: LONG, photo: 'ngang-sang', note: 'chữ dài nhất, ảnh ngang sáng' },
  { file: 'news-dai-doc-toi', template: 'news', fields: LONG, photo: 'doc-toi', note: 'chữ dài nhất, ảnh dọc tối (nền mờ của chính ảnh)' },
  { file: 'news-ngan-doc-sang', template: 'news', fields: SHORT, photo: 'doc-sang', note: 'chữ ngắn, ảnh dọc sáng' },
  { file: 'news-ngan-ngang-toi', template: 'news', fields: SHORT, photo: 'ngang-toi', note: 'chữ ngắn, ảnh ngang tối' },
  { file: 'notice-dai', template: 'notice', fields: { ...LONG, badge: 'Thông báo' }, photo: null, note: 'chữ dài nhất' },
  { file: 'notice-ngan', template: 'notice', fields: { ...SHORT, badge: 'Lịch' }, photo: null, note: 'chữ ngắn' },
  { file: 'celebrate-dai-ngang-sang', template: 'celebrate', fields: LONG, photo: 'ngang-sang', note: 'chữ dài nhất, ảnh ngang sáng' },
  { file: 'celebrate-dai-doc-toi', template: 'celebrate', fields: LONG, photo: 'doc-toi', note: 'chữ dài nhất, ảnh dọc tối' },
  { file: 'celebrate-ngan-khong-anh', template: 'celebrate', fields: { ...SHORT, badge: 'Chúc mừng' }, photo: null, note: 'chữ ngắn, không ảnh' },
  { file: 'admission-dai', template: 'admission', fields: { ...LONG, badge: 'Tuyển sinh 2027' }, photo: null, note: 'chữ dài nhất' },
  { file: 'admission-ngan', template: 'admission', fields: { ...SHORT, badge: 'Tuyển sinh' }, photo: null, note: 'chữ ngắn' },
  { file: 'learning-dai', template: 'learning', fields: LEARNING_LONG, photo: null, note: 'câu dài nhất' },
  { file: 'learning-ngan', template: 'learning', fields: { ...SHORT, badge: 'Góc học tập', headline: 'Có chí thì nên.', source: 'Tục ngữ' }, photo: null, note: 'câu ngắn' },
];

const rows: string[] = [];
for (const s of samples) {
  const started = Date.now();
  const image = await renderCard({ template: s.template, fields: s.fields, photo: s.photo ? photos[s.photo] : null, schoolName: 'Trường THPT Phan Văn Hớn' });
  const size = readImageSize(image);
  writeFileSync(join(out, `${s.file}.jpg`), image);
  const info = SOCIAL_CARD_TEMPLATE_INFO[s.template];
  rows.push(`| [${s.file}.jpg](${s.file}.jpg) | ${info.name} (\`${s.template}\`) | ${size?.width} × ${size?.height}, ${Math.round(image.length / 1024)} KB, ${Date.now() - started} ms | ${s.note} | ${info.description} |`);
  console.log(`${s.file}.jpg  ${size?.width}x${size?.height}  ${Math.round(image.length / 1024)} KB`);
}
writeFileSync(
  join(out, 'README.md'),
  `# Ảnh mẫu mạng xã hội (bước 54)\n\nKích thước chuẩn ${SOCIAL_CARD_SIZE.width} × ${SOCIAL_CARD_SIZE.height} (4:5), JPEG chất lượng 90, font Be Vietnam Pro. Ảnh nền là ảnh giả (máy dev không có ảnh của trường).\n\n| Tệp | Mẫu | Kích thước | Bộ chữ / ảnh | Dùng khi nào |\n|---|---|---|---|---|\n${rows.join('\n')}\n`,
);
console.log(`Đã ghi ${samples.length} ảnh vào ${out}`);
