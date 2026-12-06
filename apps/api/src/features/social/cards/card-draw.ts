// Bước 54 – vẽ ảnh mạng xã hội theo 5 mẫu của trường. Chạy TRONG worker (render-card.ts); tệp này KHÔNG import gì lúc chạy
// (thư viện canvas và hàm dàn chữ được truyền vào) để worker nạp được cả bản .ts khi test lẫn bản .js khi build.
// Màu lấy từ BRAND_COLORS (truyền vào), chữ Be Vietnam Pro (font đăng ký trong worker).
import type * as Canvas from '@napi-rs/canvas';
import type * as Layout from './card-layout.js';

export const FONT = 'Be Vietnam Pro';

export interface DrawInput {
  template: 'news' | 'notice' | 'celebrate' | 'admission' | 'learning';
  fields: { badge?: string; headline: string; subline?: string; dateLabel?: string; bigNumber?: string; bigLabel?: string; source?: string };
  photo: Uint8Array | null;
  schoolName: string;
  // Màu đã đổi sang cú pháp canvas (canvasColor); `marginRed` là lề đỏ đậm, `paperLine` đường ô li.
  colors: { background: string; surface: string; foreground: string; muted: string; primary: string; primarySoft: string; accent: string; navy: string; heroFrom: string; heroTo: string; paperLine: string; paperLineStrong: string; marginRed: string };
  width: number;
  height: number;
}

type Lib = Pick<typeof Canvas, 'createCanvas' | 'loadImage'>;

const font = (weight: number, size: number) => `${weight} ${size}px "${FONT}"`;
const M = 72; // lề

export async function drawCard(lib: Lib, layout: typeof Layout, input: DrawInput): Promise<Uint8Array> {
  const { width: W, height: H, colors: C } = input;
  const canvas = lib.createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const photo = input.photo ? await lib.loadImage(Buffer.from(input.photo)) : null;
  // Đo trước, vẽ sau: chạy cùng một hàm dàn trang với `dry = true` để biết chiều cao khối chữ rồi mới căn vị trí.
  let dry = false;
  const measureAt = (weight: number) => (text: string, size: number) => {
    ctx.font = font(weight, size);
    return ctx.measureText(text).width;
  };

  // ── phần dùng chung ──
  const paper = (bg: string) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = C.paperLineStrong;
    ctx.lineWidth = 2;
    for (let y = 48; y < H; y += 48) line(0, y, W, y);
    for (let x = 48; x < W; x += 48) line(x, 0, x, H);
    ctx.strokeStyle = C.marginRed;
    ctx.lineWidth = 4;
    line(M + 40, 0, M + 40, H);
  };
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  // Nhãn dạng viên thuốc; trả chiều cao.
  const badge = (text: string | undefined, x: number, y: number, bg: string, fg: string, align: 'left' | 'center' = 'left') => {
    if (!text) return 0;
    const label = text.toUpperCase();
    if (dry) return 56;
    ctx.font = font(700, 28);
    const w = ctx.measureText(label).width + 48;
    const left = align === 'center' ? x - w / 2 : x;
    ctx.fillStyle = bg;
    roundRect(left, y, w, 56, 28);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(label, left + 24, y + 29);
    return 56;
  };
  const text = (lines: string[], x: number, y: number, size: number, weight: number, color: string, lineHeight = 1.22, align: CanvasTextAlign = 'left') => {
    if (dry) return lines.length * size * lineHeight;
    ctx.font = font(weight, size);
    ctx.fillStyle = color;
    ctx.textBaseline = 'top';
    ctx.textAlign = align;
    lines.forEach((l, i) => ctx.fillText(l, x, y + i * size * lineHeight));
    ctx.textAlign = 'left';
    return lines.length * size * lineHeight;
  };
  const headline = (x: number, y: number, maxWidth: number, sizes: number[], maxLines: number, color: string, align: CanvasTextAlign = 'left') => {
    const fit = layout.fitHeadline(input.fields.headline, { sizes, maxWidth, maxLines, measure: measureAt(800) });
    return text(fit.lines, x, y, fit.size, 800, color, 1.18, align);
  };
  const subline = (x: number, y: number, maxWidth: number, size: number, maxLines: number, color: string, align: CanvasTextAlign = 'left') => {
    if (!input.fields.subline) return 0;
    const { lines } = layout.wrapLines(input.fields.subline, maxWidth, size, measureAt(500), maxLines);
    return text(lines, x, y, size, 500, color, 1.35, align);
  };
  // Chân ảnh: dấu chữ "PVH" trong vòng tròn + tên trường (chưa có logo chính thức).
  const footer = (y: number, fg: string, align: 'left' | 'center' = 'left') => {
    ctx.font = font(700, 30);
    const name = input.schoolName.toUpperCase();
    const nameW = ctx.measureText(name).width;
    const total = 76 + 20 + nameW;
    const x = align === 'center' ? (W - total) / 2 : M;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x + 38, y + 38, 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.font = font(800, 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('PVH', x + 38, y + 40);
    ctx.textAlign = 'left';
    ctx.font = font(700, 30);
    ctx.fillText(name, x + 96, y + 40);
  };
  // Ảnh thật vào khung: phủ kín; lệch tỉ lệ nhiều → trọn ảnh trên nền mờ của chính ảnh.
  const drawPhoto = (x: number, y: number, w: number, h: number) => {
    if (!photo) return;
    const iw = photo.width;
    const ih = photo.height;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (layout.needsBackdrop(iw, ih, w, h)) {
      const c = layout.coverCrop(iw, ih, w, h);
      ctx.filter = 'blur(28px) brightness(0.75)';
      ctx.drawImage(photo, c.sx, c.sy, c.sw, c.sh, x - 40, y - 40, w + 80, h + 80);
      ctx.filter = 'none';
      const r = layout.containRect(iw, ih, w, h);
      ctx.drawImage(photo, x + r.dx, y + r.dy, r.dw, r.dh);
    } else {
      const c = layout.coverCrop(iw, ih, w, h, 0.4);
      ctx.drawImage(photo, c.sx, c.sy, c.sw, c.sh, x, y, w, h);
    }
    ctx.restore();
  };

  // Khối chữ: đo chiều cao (dry) rồi vẽ ở `place(height)`.
  const block = (run: (y: number) => number, place: (height: number) => number) => {
    dry = true;
    const height = run(0);
    dry = false;
    run(place(height));
  };
  const f = input.fields;
  const footerTop = H - 160;
  switch (input.template) {
    case 'news': {
      // Khối chữ bám đáy (trên đường kẻ chân ảnh); ảnh thật chiếm phần còn lại phía trên (chữ ngắn → ảnh to hơn).
      const run = (y0: number) => {
        let y = y0;
        y += badge(f.badge, M, y, C.accent, '#ffffff') + 28;
        y += headline(M, y, W - 2 * M, [60, 54, 48, 44, 40], 3, '#ffffff') + 14;
        const sub = [f.dateLabel, f.subline].filter(Boolean).join(' · ');
        if (sub) {
          const { lines } = layout.wrapLines(sub, W - 2 * M, 30, measureAt(500), 3);
          y += text(lines, M, y, 30, 500, 'rgba(255, 255, 255, 0.85)', 1.35);
        }
        return y - y0;
      };
      ctx.fillStyle = C.navy;
      ctx.fillRect(0, 0, W, H);
      block(run, (h) => {
        const top = H - 190 - h;
        const photoH = Math.max(560, top + 40);
        drawPhoto(0, 0, W, photoH);
        // Dải chuyển ở mép dưới ảnh để chữ tách khỏi ảnh.
        const g = ctx.createLinearGradient(0, photoH - 180, 0, photoH);
        g.addColorStop(0, 'rgba(12, 59, 94, 0)');
        g.addColorStop(1, C.navy);
        ctx.fillStyle = g;
        ctx.fillRect(0, photoH - 180, W, 180);
        return top;
      });
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 2;
      line(M, H - 150, W - M, H - 150);
      footer(H - 122, '#ffffff');
      break;
    }
    case 'notice': {
      paper(C.surface);
      const x = M + 80;
      const maxW = W - x - M;
      const d = layout.splitDateLabel(f.dateLabel ?? '');
      const run = (y0: number) => {
        let y = y0;
        y += badge(f.badge, x, y, C.primary, '#ffffff') + 36;
        if (d.big) {
          y += text([d.big], x - 8, y, 220, 800, C.navy, 1.02);
          if (d.small) y += text([d.small], x, y, 56, 700, C.primary) + 16;
        }
        if (!dry) {
          ctx.fillStyle = C.accent;
          ctx.fillRect(x, y + 12, 120, 8);
        }
        y += 52;
        y += headline(x, y, maxW, [64, 58, 52, 46, 40], 3, C.navy) + 18;
        y += subline(x, y, maxW, 32, 3, C.muted);
        return y - y0;
      };
      block(run, (h) => Math.max(88, (footerTop - h) / 2 - 10));
      ctx.fillStyle = C.navy;
      ctx.fillRect(0, footerTop, W, 160);
      footer(H - 118, '#ffffff');
      break;
    }
    case 'celebrate': {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, C.heroFrom);
      g.addColorStop(1, C.navy);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 3;
      ctx.strokeRect(40, 40, W - 80, H - 80);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(56, 56, W - 112, H - 112);
      const pw = 560;
      const ph = 360;
      const run = (y0: number) => {
        let y = y0;
        y += badge(f.badge, W / 2, y, 'rgba(255, 255, 255, 0.16)', '#ffffff', 'center') + 44;
        if (photo) {
          if (!dry) {
            ctx.save();
            roundRect((W - pw) / 2, y, pw, ph, 24);
            ctx.clip();
            drawPhoto((W - pw) / 2, y, pw, ph);
            ctx.restore();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
            ctx.lineWidth = 4;
            roundRect((W - pw) / 2, y, pw, ph, 24);
            ctx.stroke();
          }
          y += ph + 52;
        }
        y += headline(W / 2, y, W - 2 * (M + 40), photo ? [64, 58, 52, 46, 40] : [88, 80, 72, 64, 56, 48], 3, '#ffffff', 'center') + 22;
        y += subline(W / 2, y, W - 2 * (M + 60), 32, 3, 'rgba(255, 255, 255, 0.85)', 'center');
        return y - y0;
      };
      block(run, (h) => Math.max(110, (H - 200 - h) / 2));
      footer(H - 170, '#ffffff', 'center');
      break;
    }
    case 'admission': {
      ctx.fillStyle = C.primary;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 2;
      for (let yy = 48; yy < H; yy += 48) line(0, yy, W, yy);
      for (let xx = 48; xx < W; xx += 48) line(xx, 0, xx, H);
      let big = 260;
      if (f.bigNumber) {
        ctx.font = font(800, big);
        while (ctx.measureText(f.bigNumber).width > W - 2 * M && big > 120) {
          big -= 10;
          ctx.font = font(800, big);
        }
      }
      const run = (y0: number) => {
        let y = y0;
        y += badge(f.badge, M, y, C.navy, '#ffffff') + 36;
        if (f.bigNumber) y += text([f.bigNumber], M - 6, y, big, 800, '#ffffff', 1.02);
        if (f.bigLabel) {
          const { lines } = layout.wrapLines(f.bigLabel, W - 2 * M, 44, measureAt(700), 2);
          y += text(lines, M, y, 44, 700, 'rgba(255, 255, 255, 0.9)') + 32;
        }
        if (!dry) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.fillRect(M, y, 120, 8);
        }
        y += 44;
        y += headline(M, y, W - 2 * M, [64, 58, 52, 46, 40], 3, '#ffffff') + 18;
        y += subline(M, y, W - 2 * M, 32, 3, 'rgba(255, 255, 255, 0.88)');
        return y - y0;
      };
      block(run, (h) => Math.max(96, (footerTop - h) / 2 - 10));
      ctx.fillStyle = C.navy;
      ctx.fillRect(0, footerTop, W, 160);
      footer(H - 118, '#ffffff');
      break;
    }
    case 'learning': {
      paper(C.surface);
      const x = M + 80;
      const maxW = W - x - M;
      const run = (y0: number) => {
        let y = y0;
        y += badge(f.badge, x, y, C.primary, '#ffffff') + 40;
        // Dấu ngoặc kép lớn, nhạt, làm nền cho câu trích.
        if (!dry) {
          ctx.font = font(800, 220);
          ctx.fillStyle = C.primarySoft;
          ctx.textBaseline = 'top';
          ctx.fillText('“', x - 16, y - 20);
        }
        y += 120;
        y += headline(x, y, maxW, [60, 54, 48, 44, 40, 36], 5, C.navy) + 28;
        if (f.source) {
          const { lines } = layout.wrapLines(`— ${f.source}`, maxW, 32, measureAt(500), 2);
          y += text(lines, x, y, 32, 500, C.muted);
        }
        return y - y0;
      };
      block(run, (h) => Math.max(88, (footerTop - h) / 2 - 10));
      ctx.fillStyle = C.navy;
      ctx.fillRect(0, footerTop, W, 160);
      footer(H - 118, '#ffffff');
      break;
    }
  }
  return canvas.encode('jpeg', 90);
}
