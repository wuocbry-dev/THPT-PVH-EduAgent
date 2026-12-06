// Bước 55 – hoạ tiết theo dịp cho ảnh mạng xã hội: hình phẳng tự vẽ bằng đường dẫn canvas (không clip art, không tài
// nguyên ngoài). Chạy TRONG worker vẽ ảnh (render-card.ts) nên tệp này KHÔNG import gì lúc chạy (chỉ kiểu), như card-draw.ts.
// Mỗi hoạ tiết vẽ trong hệ toạ độ 1000 × 1000 rồi co vào khung được giao.
//
// Màu: màu của trường (BRAND_COLORS) truyền vào; ngoài ra chỉ các bảng màu riêng dưới đây, mỗi bảng có lý do:
// - Tết: đỏ, vàng của câu đối và hoa mai, hồng hoa đào (màu truyền thống của dịp).
// - Quốc kỳ: vẽ theo quy định (xem FLAG).
// - Trung thu, thiếu nhi, nhà giáo, áo dài: màu của vật được vẽ (trăng, đèn lồng, bóng bay, hoa).
// - Trống đồng: màu đồng; tưởng niệm: gam trầm (không màu rực).
import type { SKRSContext2D } from '@napi-rs/canvas';

export type MotifKey =
  | 'tet'
  | 'lantern'
  | 'teacher'
  | 'flag'
  | 'bronze_drum'
  | 'school_drum'
  | 'ao_dai'
  | 'youth'
  | 'children'
  | 'remembrance'
  | 'graduation'
  | 'book'
  | 'generic';

export interface MotifColors {
  primary: string;
  primarySoft: string;
  accent: string;
  navy: string;
  surface: string;
  heroFrom: string;
}

// Quốc kỳ nước CHXHCN Việt Nam:
// - Hiến pháp 2013, Điều 13: "Quốc kỳ ... hình chữ nhật, chiều rộng bằng hai phần ba chiều dài, nền đỏ, ở giữa có ngôi
//   sao vàng năm cánh."
// - Kích thước sao: bán kính đường tròn ngoại tiếp ngôi sao bằng 1/5 chiều dài cờ (= 3/10 chiều rộng), tâm sao trùng tâm
//   cờ, một cánh hướng thẳng lên trên (Hướng dẫn của Bộ Văn hoá, Thể thao và Du lịch ngày 10/10/2012 về kích thước Quốc kỳ;
//   Quyết định 578 KHKY/QĐ ngày 30/12/1977 – theo Flags of the World, crwflags.com/fotw/flags/vn.html).
// - Màu: Việt Nam chưa quy định mã màu số; dùng giá trị phổ biến đỏ #DA251D (Pantone 1788), vàng #FFFF00 (theo bảng màu
//   ở en.wikipedia.org/wiki/Flag_of_Vietnam). Không biến tấu (không gợn sóng, không đổi màu), không đặt chữ hay hoạ tiết
//   khác đè lên cờ.
export const FLAG = { ratio: 2 / 3, starRadiusOfLength: 1 / 5, red: '#DA251D', yellow: '#FFFF00' } as const;

const TET = { red: '#C62828', redDark: '#8E1B1B', gold: '#F4B400', goldSoft: '#FFD54F', mai: '#FFC107', maiCenter: '#E65100', dao: '#F48FB1', daoDeep: '#EC407A', branch: '#5D4037' };
const LANTERN = { moon: '#FFE9A8', moonGlow: 'rgba(255, 233, 168, 0.18)', red: '#E53935', orange: '#FB8C00', gold: '#FDD835', stick: '#8D6E63' };
const FLOWER = { pink: '#F06292', rose: '#E57373', yellow: '#FFD54F', white: '#FAFAFA', leaf: '#4CAF50', leafDark: '#2E7D32', center: '#F9A825' };
const BRONZE = { light: '#D8B678', mid: '#B08D57', dark: '#7A5C2E', line: '#5C4320' };
const SOLEMN = { flower: '#E7E5E4', flowerShade: '#C9C5C0', leaf: '#7C8B7A', candle: '#EDE6DA', candleShade: '#CFC6B8', flame: '#E8B86D', glow: 'rgba(232, 184, 109, 0.20)' };
const KID = ['#EF5350', '#42A5F5', '#FFCA28', '#66BB6A', '#AB47BC'];
const WOOD = { body: '#A0522D', bodyDark: '#7B3F22', skin: '#F3E2C3', rivet: '#E0B04B', stick: '#6D4C41' };

type Ctx = SKRSContext2D;

// ── hình cơ bản ──
const circle = (ctx: Ctx, cx: number, cy: number, r: number, fill: string) => {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
};
const ring = (ctx: Ctx, cx: number, cy: number, r: number, stroke: string, width: number) => {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
};
// Ngôi sao n cánh, một cánh hướng lên (rotation 0). Sao 5 cánh đều: r/R = cos 72° / cos 36°.
export const STAR_INNER_RATIO = Math.cos((72 * Math.PI) / 180) / Math.cos((36 * Math.PI) / 180);
const starPath = (ctx: Ctx, cx: number, cy: number, R: number, r: number, points = 5, rotation = 0) => {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? R : r;
    const a = -Math.PI / 2 + rotation + (i * Math.PI) / points;
    const px = cx + rad * Math.cos(a);
    const py = cy + rad * Math.sin(a);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
};
const star = (ctx: Ctx, cx: number, cy: number, R: number, fill: string, points = 5, inner = STAR_INNER_RATIO, rotation = 0) => {
  starPath(ctx, cx, cy, R, R * inner, points, rotation);
  ctx.fillStyle = fill;
  ctx.fill();
};
const rrect = (ctx: Ctx, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};
const poly = (ctx: Ctx, pts: [number, number][], fill: string) => {
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
};
// Hoa n cánh tròn (mai 5 cánh, đào 5 cánh, hoa cúc nhiều cánh).
const flower = (ctx: Ctx, cx: number, cy: number, r: number, petals: number, fill: string, center: string, rotation = 0) => {
  for (let i = 0; i < petals; i++) {
    const a = rotation + (i * Math.PI * 2) / petals;
    ctx.beginPath();
    ctx.ellipse(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55, r * 0.5, r * 0.36, a, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  circle(ctx, cx, cy, r * 0.28, center);
};
const leaf = (ctx: Ctx, x: number, y: number, len: number, angle: number, fill: string) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.5, -len * 0.32, len, 0);
  ctx.quadraticCurveTo(len * 0.5, len * 0.32, 0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
};
// Cành cây: đường cong dày dần về gốc.
const branch = (ctx: Ctx, pts: [number, number][], width: number, color: string) => {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < pts.length; i++) {
    ctx.beginPath();
    ctx.moveTo(pts[i - 1]![0], pts[i - 1]![1]);
    ctx.lineTo(pts[i]![0], pts[i]![1]);
    ctx.lineWidth = Math.max(4, width * (1 - (i - 1) / pts.length));
    ctx.stroke();
  }
};

// ── từng hoạ tiết (toạ độ 0..1000) ──

function tet(ctx: Ctx) {
  // Hai câu đối đỏ viền vàng (không chữ), treo giữa.
  for (const x of [330, 590]) {
    ctx.fillStyle = TET.redDark;
    ctx.fillRect(x - 6, 96, 92, 12);
    rrect(ctx, x, 110, 80, 640, 10);
    ctx.fillStyle = TET.red;
    ctx.fill();
    ctx.strokeStyle = TET.gold;
    ctx.lineWidth = 6;
    rrect(ctx, x + 10, 122, 60, 616, 6);
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(x + 40, 200 + i * 145);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = TET.goldSoft;
      ctx.fillRect(-16, -16, 32, 32);
      ctx.restore();
    }
    // tua vàng dưới câu đối
    ctx.fillStyle = TET.gold;
    ctx.fillRect(x + 30, 750, 20, 14);
    ctx.strokeStyle = TET.gold;
    ctx.lineWidth = 4;
    for (const dx of [-12, -6, 0, 6, 12]) {
      ctx.beginPath();
      ctx.moveTo(x + 40, 764);
      ctx.lineTo(x + 40 + dx * 1.4, 830);
      ctx.stroke();
    }
  }
  // Cành mai (trái) và cành đào (phải).
  const mai: [number, number][] = [[40, 980], [130, 820], [210, 640], [260, 470], [290, 300]];
  branch(ctx, mai, 30, TET.branch);
  branch(ctx, [[210, 640], [110, 560], [60, 470]], 14, TET.branch);
  branch(ctx, [[260, 470], [180, 380]], 10, TET.branch);
  for (const [fx, fy, r] of [[290, 300, 46], [180, 380, 40], [60, 470, 42], [250, 520, 38], [140, 600, 44], [215, 700, 40], [110, 820, 46], [260, 410, 30]] as const) {
    flower(ctx, fx, fy, r, 5, TET.mai, TET.maiCenter, 0.3);
  }
  const dao: [number, number][] = [[960, 980], [880, 820], [800, 650], [760, 480], [740, 320]];
  branch(ctx, dao, 30, TET.branch);
  branch(ctx, [[800, 650], [900, 560], [940, 470]], 14, TET.branch);
  branch(ctx, [[760, 480], [830, 400]], 10, TET.branch);
  for (const [fx, fy, r] of [[740, 320, 46], [830, 400, 40], [940, 470, 42], [770, 530, 38], [880, 610, 44], [800, 720, 40], [900, 820, 46], [760, 420, 30]] as const) {
    flower(ctx, fx, fy, r, 5, TET.dao, TET.daoDeep, 0.1);
  }
  for (const [lx, ly, a] of [[230, 600, -0.6], [120, 700, 0.4], [790, 600, -2.4], [870, 700, 2.6]] as const) leaf(ctx, lx, ly, 70, a, FLOWER.leafDark);
}

function lantern(ctx: Ctx, c: MotifColors) {
  // Trăng rằm + quầng sáng.
  for (const [r, a] of [[330, 0.05], [290, 0.08], [250, 0.12]] as const) circle(ctx, 640, 300, r, `rgba(255, 233, 168, ${a})`);
  circle(ctx, 640, 300, 210, LANTERN.moon);
  circle(ctx, 580, 250, 34, 'rgba(0, 0, 0, 0.05)');
  circle(ctx, 700, 360, 22, 'rgba(0, 0, 0, 0.05)');
  // Đèn ông sao trên cán tre.
  ctx.strokeStyle = LANTERN.stick;
  ctx.lineWidth = 16;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(320, 560);
  ctx.lineTo(160, 960);
  ctx.stroke();
  star(ctx, 320, 560, 210, LANTERN.red);
  star(ctx, 320, 560, 130, LANTERN.gold);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 5;
  starPath(ctx, 320, 560, 210, 210 * STAR_INNER_RATIO);
  ctx.stroke();
  for (const [dx, dy] of [[0, 0], [-60, 30], [60, 30]] as const) {
    ctx.strokeStyle = LANTERN.gold;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(320 + dx * 0.3, 760);
    ctx.lineTo(320 + dx, 830 + dy);
    ctx.stroke();
  }
  // Hai đèn lồng tròn treo.
  for (const [lx, ly, r, color] of [[790, 640, 95, LANTERN.red], [600, 760, 75, LANTERN.orange]] as const) {
    ctx.strokeStyle = c.surface;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(lx, ly - r - 110);
    ctx.lineTo(lx, ly - r);
    ctx.stroke();
    circle(ctx, lx, ly - r - 110, 6, LANTERN.gold);
    ctx.beginPath();
    ctx.ellipse(lx, ly, r, r * 0.86, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.15)';
    ctx.lineWidth = 3;
    for (const k of [-0.5, 0, 0.5]) {
      ctx.beginPath();
      ctx.ellipse(lx, ly, r * Math.abs(k) + 4, r * 0.86, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = LANTERN.gold;
    ctx.fillRect(lx - r * 0.45, ly - r * 0.95, r * 0.9, r * 0.16);
    ctx.fillRect(lx - r * 0.45, ly + r * 0.8, r * 0.9, r * 0.16);
    ctx.fillRect(lx - 3, ly + r * 0.96, 6, r * 0.5);
  }
}

function teacher(ctx: Ctx, c: MotifColors) {
  // Quyển sách mở.
  poly(ctx, [[120, 760], [500, 820], [500, 960], [120, 900]], '#FFFFFF');
  poly(ctx, [[880, 760], [500, 820], [500, 960], [880, 900]], '#F5F5F5');
  ctx.strokeStyle = c.navy;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(120, 760);
  ctx.lineTo(500, 820);
  ctx.lineTo(880, 760);
  ctx.moveTo(500, 820);
  ctx.lineTo(500, 960);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(12, 59, 94, 0.25)';
  ctx.lineWidth = 4;
  for (let i = 1; i <= 3; i++) {
    ctx.beginPath();
    ctx.moveTo(170, 790 + i * 30);
    ctx.lineTo(450, 835 + i * 30);
    ctx.moveTo(830, 790 + i * 30);
    ctx.lineTo(550, 835 + i * 30);
    ctx.stroke();
  }
  // Viên phấn trắng trên trang sách.
  ctx.save();
  ctx.translate(700, 830);
  ctx.rotate(-0.35);
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.lineWidth = 3;
  ctx.fillRect(0, 0, 150, 30);
  ctx.strokeRect(0, 0, 150, 30);
  ctx.restore();
  // Bó hoa: cuống, giấy gói, hoa.
  ctx.strokeStyle = FLOWER.leafDark;
  ctx.lineWidth = 10;
  for (const [tx, ty] of [[360, 260], [500, 200], [640, 260], [430, 340], [570, 340]] as const) {
    ctx.beginPath();
    ctx.moveTo(500, 690);
    ctx.quadraticCurveTo((500 + tx) / 2, ty + 160, tx, ty);
    ctx.stroke();
  }
  for (const [lx, ly, a] of [[440, 520, -2.2], [560, 520, -0.9], [400, 430, -2.6], [600, 430, -0.5]] as const) leaf(ctx, lx, ly, 90, a, FLOWER.leaf);
  poly(ctx, [[360, 470], [640, 470], [540, 760], [460, 760]], c.primary);
  poly(ctx, [[360, 470], [500, 470], [470, 760], [460, 760]], c.heroFrom);
  ctx.fillStyle = TET.red;
  rrect(ctx, 440, 600, 120, 36, 12);
  ctx.fill();
  for (const [fx, fy, r, color] of [[360, 260, 70, FLOWER.pink], [500, 190, 80, FLOWER.rose], [640, 260, 70, FLOWER.yellow], [430, 340, 60, FLOWER.white], [570, 340, 60, FLOWER.pink]] as const) {
    flower(ctx, fx, fy, r, 8, color, FLOWER.center, 0.2);
  }
}

// Quốc kỳ phẳng đúng tỉ lệ trong khung 1000 (cờ rộng 800 → cao 533), cán cờ xám bên trái (ngoài lá cờ).
function flag(ctx: Ctx) {
  const L = 760;
  const H = L * FLAG.ratio;
  const x = 170;
  const y = (1000 - H) / 2 - 40;
  ctx.fillStyle = '#9E9E9E';
  ctx.fillRect(x - 26, y - 30, 16, 1000 - (y - 30) - 40);
  circle(ctx, x - 18, y - 36, 16, '#BDBDBD');
  ctx.fillStyle = FLAG.red;
  ctx.fillRect(x, y, L, H);
  star(ctx, x + L / 2, y + H / 2, L * FLAG.starRadiusOfLength, FLAG.yellow);
}

function bronzeDrum(ctx: Ctx) {
  const cx = 500;
  const cy = 500;
  circle(ctx, cx, cy, 470, BRONZE.dark);
  circle(ctx, cx, cy, 450, BRONZE.mid);
  // Các vành hoa văn: vạch, chấm tròn, răng cưa (cách điệu mặt trống đồng Đông Sơn, không chép hình chim/người).
  const rings = [430, 380, 330, 280, 230, 180];
  rings.forEach((r, i) => {
    ring(ctx, cx, cy, r, BRONZE.line, 4);
    const n = Math.round(r / 6);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rr = r - 25;
      if (i % 3 === 0) {
        circle(ctx, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 7, BRONZE.light);
      } else if (i % 3 === 1) {
        ctx.strokeStyle = BRONZE.line;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8));
        ctx.lineTo(cx + Math.cos(a) * (r - 42), cy + Math.sin(a) * (r - 42));
        ctx.stroke();
      } else {
        ring(ctx, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 9, BRONZE.dark, 3);
      }
    }
  });
  circle(ctx, cx, cy, 160, BRONZE.light);
  // Ngôi sao 14 cánh giữa mặt trống.
  star(ctx, cx, cy, 150, BRONZE.dark, 14, 0.35);
  circle(ctx, cx, cy, 44, BRONZE.light);
}

function schoolDrum(ctx: Ctx, c: MotifColors) {
  // Dây cờ đuôi nheo phía trên.
  ctx.strokeStyle = c.navy;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(40, 120);
  ctx.quadraticCurveTo(500, 260, 960, 120);
  ctx.stroke();
  const colors = [c.primary, TET.gold, TET.red, c.accent, c.navy];
  for (let i = 0; i < 9; i++) {
    const t = (i + 0.5) / 9;
    const px = 40 + t * 920;
    const py = 120 + 2 * t * (1 - t) * 140;
    poly(ctx, [[px - 34, py], [px + 34, py], [px, py + 80]], colors[i % colors.length]!);
  }
  // Thân trống (nhìn nghiêng), mặt trống, đinh tán.
  const cx = 500;
  const top = 420;
  const bottom = 860;
  const rx = 300;
  const ry = 80;
  ctx.fillStyle = WOOD.bodyDark;
  ctx.beginPath();
  ctx.ellipse(cx, bottom, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = WOOD.body;
  ctx.beginPath();
  ctx.moveTo(cx - rx, top);
  ctx.bezierCurveTo(cx - rx - 40, (top + bottom) / 2, cx - rx - 40, (top + bottom) / 2, cx - rx, bottom);
  ctx.ellipse(cx, bottom, rx, ry, 0, Math.PI, 0, true);
  ctx.bezierCurveTo(cx + rx + 40, (top + bottom) / 2, cx + rx + 40, (top + bottom) / 2, cx + rx, top);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = TET.red;
  ctx.fillRect(cx - rx - 30, (top + bottom) / 2 - 28, 2 * rx + 60, 56);
  ctx.fillStyle = WOOD.skin;
  ctx.beginPath();
  ctx.ellipse(cx, top, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = WOOD.bodyDark;
  ctx.lineWidth = 8;
  ctx.stroke();
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    circle(ctx, cx + Math.cos(a) * (rx - 14), top + Math.sin(a) * (ry - 8), 7, WOOD.rivet);
  }
  // Hai dùi trống bắt chéo.
  for (const [x1, y1, x2, y2] of [[230, 230, 560, 400], [770, 230, 440, 400]] as const) {
    ctx.strokeStyle = WOOD.stick;
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    circle(ctx, x2, y2, 22, WOOD.stick);
  }
}

function aoDai(ctx: Ctx, c: MotifColors) {
  // Hoa sen hai bên.
  for (const [cx, cy, s] of [[150, 780, 1], [860, 820, 0.85]] as const) {
    leaf(ctx, cx - 140 * s, cy + 80 * s, 180 * s, -0.25, FLOWER.leafDark);
    leaf(ctx, cx + 20 * s, cy + 100 * s, 160 * s, -0.1, FLOWER.leaf);
    for (const [a, len] of [[-1.57, 170], [-2.1, 150], [-1.04, 150], [-2.6, 120], [-0.54, 120]] as const) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a + Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-48 * s, -len * 0.55 * s, 0, -len * s);
      ctx.quadraticCurveTo(48 * s, -len * 0.55 * s, 0, 0);
      ctx.fillStyle = a === -1.57 ? FLOWER.pink : '#F8BBD0';
      ctx.fill();
      ctx.restore();
    }
  }
  // Áo dài treo (nhìn thẳng): quần trắng ống rộng, vạt sau bay nhẹ sang trái, vạt trước dài thẳng, thân áo ôm, tay dài.
  // quần trắng
  poly(ctx, [[430, 520], [570, 520], [640, 960], [520, 960], [500, 640], [480, 960], [360, 960]], '#FFFFFF');
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(500, 640);
  ctx.lineTo(500, 560);
  ctx.stroke();
  // vạt sau: cong, bay sang trái
  ctx.beginPath();
  ctx.moveTo(445, 470);
  ctx.lineTo(530, 470);
  ctx.bezierCurveTo(520, 640, 470, 820, 380, 950);
  ctx.lineTo(250, 920);
  ctx.bezierCurveTo(360, 790, 420, 640, 445, 470);
  ctx.closePath();
  ctx.fillStyle = c.heroFrom;
  ctx.fill();
  // thân áo + tay (ôm, eo thắt)
  ctx.fillStyle = c.primary;
  ctx.beginPath();
  ctx.moveTo(455, 150); // cổ trái
  ctx.lineTo(545, 150);
  ctx.quadraticCurveTo(600, 175, 640, 195); // vai phải
  ctx.lineTo(735, 560); // tay phải (dài, hẹp)
  ctx.lineTo(690, 575);
  ctx.lineTo(605, 300);
  ctx.quadraticCurveTo(590, 400, 575, 470); // eo phải
  ctx.lineTo(425, 470);
  ctx.quadraticCurveTo(410, 400, 395, 300); // eo trái
  ctx.lineTo(310, 575);
  ctx.lineTo(265, 560);
  ctx.lineTo(360, 195);
  ctx.quadraticCurveTo(400, 175, 455, 150);
  ctx.closePath();
  ctx.fill();
  // vạt trước: dài, thẳng, hơi loe
  ctx.beginPath();
  ctx.moveTo(430, 465);
  ctx.lineTo(570, 465);
  ctx.bezierCurveTo(590, 640, 610, 820, 620, 960);
  ctx.lineTo(400, 960);
  ctx.bezierCurveTo(400, 820, 410, 640, 430, 465);
  ctx.closePath();
  ctx.fillStyle = c.primary;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(500, 480);
  ctx.lineTo(505, 950);
  ctx.stroke();
  // cổ áo đứng + đường cài chéo + khuy
  poly(ctx, [[455, 112], [545, 112], [548, 152], [452, 152]], c.navy);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(500, 152);
  ctx.quadraticCurveTo(560, 190, 590, 290);
  ctx.stroke();
  for (let i = 0; i < 4; i++) circle(ctx, 528 + i * 18, 172 + i * 34, 7, '#FFFFFF');
}

function youth(ctx: Ctx, c: MotifColors) {
  // Tia sáng.
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    ctx.strokeStyle = k % 2 ? 'rgba(244, 180, 0, 0.55)' : 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(500 + Math.cos(a) * 360, 420 + Math.sin(a) * 360);
    ctx.lineTo(500 + Math.cos(a) * 440, 420 + Math.sin(a) * 440);
    ctx.stroke();
  }
  // Huy hiệu tròn (cách điệu, không chép huy hiệu chính thức).
  circle(ctx, 500, 420, 320, c.navy);
  circle(ctx, 500, 420, 290, '#FFFFFF');
  circle(ctx, 500, 420, 260, c.primary);
  ring(ctx, 500, 420, 220, 'rgba(255, 255, 255, 0.6)', 6);
  star(ctx, 500, 420, 170, TET.gold);
  // Dải lụa đỏ.
  poly(ctx, [[150, 700], [850, 700], [820, 820], [180, 820]], TET.red);
  poly(ctx, [[150, 700], [60, 760], [110, 800], [60, 860], [200, 820]], TET.redDark);
  poly(ctx, [[850, 700], [940, 760], [890, 800], [940, 860], [800, 820]], TET.redDark);
  ctx.strokeStyle = TET.gold;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(190, 730);
  ctx.lineTo(810, 730);
  ctx.moveTo(200, 790);
  ctx.lineTo(800, 790);
  ctx.stroke();
}

function children(ctx: Ctx) {
  // Cánh diều + đuôi nơ.
  poly(ctx, [[720, 80], [880, 240], [720, 440], [560, 240]], KID[1]!);
  poly(ctx, [[720, 80], [880, 240], [720, 240]], '#64B5F6');
  poly(ctx, [[560, 240], [720, 240], [720, 440]], '#1E88E5');
  ctx.strokeStyle = '#455A64';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(720, 440);
  ctx.bezierCurveTo(760, 560, 640, 640, 700, 780);
  ctx.stroke();
  for (const [bx, by, color] of [[735, 520, KID[0]], [680, 620, KID[2]], [700, 720, KID[3]]] as const) {
    poly(ctx, [[bx - 30, by - 18], [bx, by], [bx - 30, by + 18]], color!);
    poly(ctx, [[bx + 30, by - 18], [bx, by], [bx + 30, by + 18]], color!);
  }
  // Ba quả bóng bay.
  for (const [bx, by, r, color] of [[230, 330, 120, KID[0]], [400, 260, 110, KID[2]], [320, 500, 100, KID[4]]] as const) {
    ctx.strokeStyle = '#78909C';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(bx, by + r * 1.15);
    ctx.bezierCurveTo(bx - 30, by + r * 1.6, bx + 40, by + r * 2.2, 330, 950);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(bx, by, r * 0.86, r, 0, 0, Math.PI * 2);
    ctx.fillStyle = color!;
    ctx.fill();
    poly(ctx, [[bx - 14, by + r + 16], [bx + 14, by + r + 16], [bx, by + r - 4]], color!);
    ctx.beginPath();
    ctx.ellipse(bx - r * 0.35, by - r * 0.4, r * 0.16, r * 0.26, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fill();
  }
  for (const [sx, sy, r, color] of [[520, 560, 40, KID[2]], [880, 560, 34, KID[0]], [560, 860, 46, KID[3]], [860, 880, 30, KID[4]]] as const) star(ctx, sx, sy, r, color!);
}

function remembrance(ctx: Ctx) {
  // Quầng sáng nến (nhẹ), cây nến, cành hoa trắng. Gam trầm, không màu rực.
  for (const [r, a] of [[260, 0.06], [200, 0.09], [140, 0.12]] as const) circle(ctx, 640, 300, r, `rgba(232, 184, 109, ${a})`);
  ctx.fillStyle = SOLEMN.candleShade;
  ctx.fillRect(570, 420, 140, 500);
  ctx.fillStyle = SOLEMN.candle;
  ctx.fillRect(570, 420, 100, 500);
  ctx.beginPath();
  ctx.ellipse(640, 420, 70, 16, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#F5F0E6';
  ctx.fill();
  ctx.strokeStyle = '#5D5348';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(640, 420);
  ctx.lineTo(640, 380);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(640, 250);
  ctx.bezierCurveTo(690, 320, 680, 380, 640, 390);
  ctx.bezierCurveTo(600, 380, 590, 320, 640, 250);
  ctx.fillStyle = SOLEMN.flame;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(640, 360, 14, 24, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#F7E3BF';
  ctx.fill();
  // Cành hoa trắng (cúc/huệ cách điệu) bên trái.
  ctx.strokeStyle = SOLEMN.leaf;
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  for (const [tx, ty] of [[260, 300], [380, 380], [180, 450]] as const) {
    ctx.beginPath();
    ctx.moveTo(380, 940);
    ctx.quadraticCurveTo(320, 640, tx, ty);
    ctx.stroke();
  }
  for (const [lx, ly, a] of [[330, 700, -2.3], [350, 600, -0.8], [300, 520, -2.6]] as const) leaf(ctx, lx, ly, 100, a, SOLEMN.leaf);
  for (const [fx, fy, r] of [[260, 300, 78], [380, 380, 64], [180, 450, 60]] as const) {
    flower(ctx, fx, fy, r, 12, SOLEMN.flowerShade, SOLEMN.flowerShade, 0.13);
    flower(ctx, fx, fy, r * 0.82, 12, SOLEMN.flower, '#D9CBA3', 0);
  }
}

function graduation(ctx: Ctx, c: MotifColors) {
  // Cuộn bằng có nơ đỏ.
  ctx.save();
  ctx.translate(560, 760);
  ctx.rotate(-0.25);
  rrect(ctx, -300, -60, 600, 120, 60);
  ctx.fillStyle = '#FFF8E1';
  ctx.fill();
  ctx.strokeStyle = '#D7CCA8';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(300, 0, 26, 60, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#EFE3BD';
  ctx.fill();
  ctx.fillStyle = TET.red;
  ctx.fillRect(-40, -64, 60, 128);
  poly(ctx, [[-10, 60], [-60, 170], [-20, 150], [0, 190]], TET.red);
  poly(ctx, [[-10, 60], [40, 170], [0, 150], [-20, 190]], TET.redDark);
  ctx.restore();
  // Mũ tốt nghiệp.
  poly(ctx, [[500, 140], [900, 300], [500, 460], [100, 300]], c.navy);
  poly(ctx, [[500, 140], [900, 300], [500, 300]], '#16486F');
  ctx.beginPath();
  ctx.moveTo(260, 360);
  ctx.lineTo(260, 500);
  ctx.quadraticCurveTo(500, 600, 740, 500);
  ctx.lineTo(740, 360);
  ctx.lineTo(500, 460);
  ctx.closePath();
  ctx.fillStyle = '#0A2E4A';
  ctx.fill();
  circle(ctx, 500, 300, 20, TET.gold);
  ctx.strokeStyle = TET.gold;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(500, 300);
  ctx.quadraticCurveTo(760, 330, 800, 420);
  ctx.lineTo(800, 560);
  ctx.stroke();
  poly(ctx, [[780, 560], [820, 560], [835, 660], [765, 660]], TET.gold);
}

function book(ctx: Ctx, c: MotifColors) {
  const books: [number, number, string][] = [
    [160, 760, c.navy],
    [200, 640, c.primary],
    [140, 520, c.accent],
    [220, 400, TET.red],
  ];
  for (const [x, y, color] of books) {
    rrect(ctx, x, y, 620, 110, 14);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(x + 560, y + 12, 50, 86);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(x + 60, y + 44, 300, 10);
    ctx.fillRect(x + 60, y + 64, 200, 8);
  }
  // Bút chì đặt chéo trên chồng sách.
  ctx.save();
  ctx.translate(520, 330);
  ctx.rotate(-0.42);
  ctx.fillStyle = TET.gold;
  ctx.fillRect(-260, -24, 440, 48);
  ctx.fillStyle = '#F48FB1';
  ctx.fillRect(-300, -24, 40, 48);
  ctx.fillStyle = '#BDBDBD';
  ctx.fillRect(-268, -24, 12, 48);
  poly(ctx, [[180, -24], [260, 0], [180, 24]], '#F3E2C3');
  poly(ctx, [[232, -9], [260, 0], [232, 9]], '#37474F');
  ctx.restore();
  // Tia sáng nhỏ.
  for (const [sx, sy, r] of [[820, 220, 40], [880, 360, 26], [760, 120, 22]] as const) star(ctx, sx, sy, r, TET.gold, 4, 0.35);
}

function generic(ctx: Ctx, c: MotifColors) {
  ring(ctx, 500, 500, 420, c.primarySoft, 18);
  ring(ctx, 500, 500, 330, 'rgba(255, 255, 255, 0.55)', 6);
  ring(ctx, 500, 500, 240, c.accent, 10);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    circle(ctx, 500 + Math.cos(a) * 330, 500 + Math.sin(a) * 330, k % 3 ? 14 : 24, k % 2 ? TET.gold : '#FFFFFF');
  }
  star(ctx, 500, 500, 150, TET.gold, 8, 0.45);
  for (const [sx, sy, r] of [[180, 180, 40], [840, 220, 30], [820, 820, 44], [170, 800, 28]] as const) star(ctx, sx, sy, r, '#FFFFFF', 4, 0.32);
}

const DRAW: Record<MotifKey, (ctx: Ctx, c: MotifColors) => void> = {
  tet,
  lantern,
  teacher,
  flag,
  bronze_drum: bronzeDrum,
  school_drum: schoolDrum,
  ao_dai: aoDai,
  youth,
  children,
  remembrance,
  graduation,
  book,
  generic,
};

export const MOTIF_KEYS = Object.keys(DRAW) as MotifKey[];

// Hoạ tiết vẽ được ở cả hai góc khung ảnh (cành, hoa, bóng bay…). Hoạ tiết là MỘT vật (Quốc kỳ, trăng, trống đồng, nến…)
// chỉ vẽ một lần để không thành hai lá cờ, hai mặt trăng.
export const MOTIF_TWO_CORNERS: ReadonlySet<string> = new Set(['tet', 'children', 'generic', 'ao_dai', 'teacher']);

// Vẽ hoạ tiết vào khung (x, y, w, h): co đều, căn giữa. Khoá lạ → hoạ tiết chung (không bao giờ ném lỗi vì khoá).
export function drawMotif(ctx: Ctx, motif: string, x: number, y: number, w: number, h: number, colors: MotifColors): void {
  const draw = DRAW[motif as MotifKey] ?? DRAW.generic;
  const s = Math.min(w, h) / 1000;
  ctx.save();
  ctx.translate(x + (w - 1000 * s) / 2, y + (h - 1000 * s) / 2);
  ctx.scale(s, s);
  draw(ctx, colors);
  ctx.restore();
}

// Nền và màu chữ của mẫu "Mừng dịp lễ" theo hoạ tiết; dịp trang trọng luôn dùng nền trầm (không màu rực).
export interface MotifScheme {
  background: [string, string]; // gradient trên → dưới
  text: string;
  muted: string;
  label: string; // màu tên dịp
  frame: string; // viền khung ảnh
  dark: boolean;
  paper: boolean; // nền giấy ô li của trường
}

export function motifScheme(motif: string, solemn: boolean, c: MotifColors): MotifScheme {
  if (solemn) return { background: ['#1F2A37', '#111827'], text: '#F3F4F6', muted: 'rgba(243, 244, 246, 0.78)', label: '#D9C79A', frame: 'rgba(217, 199, 154, 0.7)', dark: true, paper: false };
  switch (motif as MotifKey) {
    case 'tet':
      return { background: ['#FFF6E5', '#FFE2B8'], text: TET.redDark, muted: '#6D4C41', label: TET.red, frame: TET.gold, dark: false, paper: false };
    case 'lantern':
      return { background: [c.navy, '#08213A'], text: '#FFFFFF', muted: 'rgba(255, 255, 255, 0.82)', label: LANTERN.gold, frame: LANTERN.gold, dark: true, paper: false };
    case 'ao_dai':
      return { background: ['#FFF5F8', '#FCE1EA'], text: c.navy, muted: '#5B6472', label: '#C2185B', frame: '#F48FB1', dark: false, paper: false };
    case 'children':
      return { background: ['#E3F2FD', '#FFF8E1'], text: c.navy, muted: '#4B5563', label: '#1E88E5', frame: '#FFCA28', dark: false, paper: false };
    case 'youth':
    case 'graduation':
    case 'generic':
      return { background: [c.heroFrom, c.navy], text: '#FFFFFF', muted: 'rgba(255, 255, 255, 0.85)', label: TET.goldSoft, frame: 'rgba(255, 255, 255, 0.7)', dark: true, paper: false };
    case 'bronze_drum':
      return { background: ['#3B2A16', '#1E150B'], text: '#FFF7E6', muted: 'rgba(255, 247, 230, 0.8)', label: BRONZE.light, frame: BRONZE.light, dark: true, paper: false };
    default: // teacher, flag, school_drum, book, remembrance (khi không trang trọng)
      return { background: [c.surface, c.surface], text: c.navy, muted: '#4B5563', label: c.primary, frame: c.primary, dark: false, paper: true };
  }
}
