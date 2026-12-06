import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { BRAND_COLORS, canvasColor, SOCIAL_CARD_SIZE } from '@pvh/shared';
import type { DrawInput } from './card-draw.js';

// Bước 54 – vẽ ảnh mạng xã hội (1080 × 1350, JPEG ~90) trong worker thread có hạn thời gian (10 giây) và giới hạn bộ nhớ, như
// pdf-cover.ts. Worker tự đăng ký font Be Vietnam Pro rồi nạp card-layout + card-draw bằng URL (bản build .js; khi test .ts).
// Ảnh thật truyền vào là bytes (nơi gọi đọc qua StorageService), không tải qua URL.

const RENDER_TIMEOUT_MS = 10_000;
const RENDER_MEMORY_MB = 256;
export const FONT_FILES = ['BeVietnamPro-Regular.ttf', 'BeVietnamPro-Medium.ttf', 'BeVietnamPro-Bold.ttf', 'BeVietnamPro-ExtraBold.ttf'] as const;

export class CardRenderError extends Error {}

const WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const canvas = await import(workerData.canvasUrl);
    for (const path of workerData.fonts) canvas.GlobalFonts.registerFromPath(path);
    const layout = await import(workerData.layoutUrl);
    const draw = await import(workerData.drawUrl);
    const motifs = await import(workerData.motifsUrl);
    const image = await draw.drawCard(canvas, layout, workerData.input, motifs);
    parentPort.postMessage({ ok: true, image });
  } catch (err) {
    parentPort.postMessage({ ok: false, message: String((err && err.message) || err), textError: !!(err && err.constructor && err.constructor.name === 'CardTextError') });
  }
})();
`;

// Gốc gói apps/api: đi ngược lên từ tệp này tới package.json có name "api" (không theo độ sâu thư mục, nên chạy được cả .ts
// khi test lẫn bản build trong dist/). assets/ nằm ngoài src nên nest build không chép: triển khai phải chép cả assets/.
let root: string | undefined;
export function apiPackageRoot(): string {
  if (root) return root;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        if ((JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string }).name === 'api') return (root = dir);
      } catch {
        // package.json hỏng: đi tiếp lên trên
      }
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Không tìm thấy thư mục gốc của gói api (package.json name "api")');
    dir = parent;
  }
}

export const fontPaths = () => FONT_FILES.map((f) => join(apiPackageRoot(), 'assets', 'fonts', f));

const moduleUrl = (name: string) => {
  const ext = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
  return new URL(`./${name}${ext}`, import.meta.url).href;
};
let canvasUrl: string | undefined;
const canvasModuleUrl = () => (canvasUrl ??= pathToFileURL(createRequire(import.meta.url).resolve('@napi-rs/canvas')).href);

export const CARD_COLORS: DrawInput['colors'] = {
  background: BRAND_COLORS.background,
  surface: BRAND_COLORS.surface,
  foreground: BRAND_COLORS.foreground,
  muted: BRAND_COLORS.muted,
  primary: BRAND_COLORS.primary,
  primarySoft: BRAND_COLORS.primarySoft,
  accent: BRAND_COLORS.accent,
  navy: BRAND_COLORS.navy,
  heroFrom: BRAND_COLORS.heroFrom,
  heroTo: BRAND_COLORS.heroTo,
  paperLine: canvasColor(BRAND_COLORS.paperLine),
  paperLineStrong: canvasColor(BRAND_COLORS.paperLineStrong),
  // Lề đỏ của website (rất nhạt trên màn hình) đậm hơn trên ảnh để thấy rõ khi thu nhỏ trên điện thoại.
  marginRed: canvasColor(BRAND_COLORS.paperMargin, 0.45),
};

export interface RenderCardInput {
  template: DrawInput['template'];
  fields: DrawInput['fields'];
  photo: Buffer | null;
  schoolName: string;
  motif?: string | null; // bước 55: khoá hoạ tiết (SOCIAL_MOTIFS)
  solemn?: boolean;
}

// Lỗi chữ (tiêu đề quá dài) → CardRenderError với câu tiếng Việt cho người dùng; lỗi khác/quá giờ → CardRenderError chung.
export function renderCard(input: RenderCardInput, options: { timeoutMs?: number } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const drawInput: DrawInput = {
      template: input.template,
      fields: input.fields,
      photo: input.photo ? new Uint8Array(input.photo) : null,
      schoolName: input.schoolName,
      motif: input.motif ?? null,
      solemn: input.solemn ?? false,
      colors: CARD_COLORS,
      width: SOCIAL_CARD_SIZE.width,
      height: SOCIAL_CARD_SIZE.height,
    };
    let worker: Worker;
    try {
      worker = new Worker(WORKER_CODE, {
        eval: true,
        workerData: { canvasUrl: canvasModuleUrl(), layoutUrl: moduleUrl('card-layout'), drawUrl: moduleUrl('card-draw'), motifsUrl: moduleUrl('card-motifs'), fonts: fontPaths(), input: drawInput },
        resourceLimits: { maxOldGenerationSizeMb: RENDER_MEMORY_MB, maxYoungGenerationSizeMb: 64 },
        stdout: true,
        stderr: true,
      });
    } catch {
      reject(new CardRenderError('Không vẽ được ảnh lúc này, hãy thử lại'));
      return;
    }
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new CardRenderError('Vẽ ảnh quá thời gian cho phép, hãy thử lại'))), options.timeoutMs ?? RENDER_TIMEOUT_MS);
    worker.once('message', (msg: { ok: boolean; image?: Uint8Array; message?: string; textError?: boolean }) => {
      if (msg.ok && msg.image && msg.image[0] === 0xff && msg.image[1] === 0xd8) done(() => resolve(Buffer.from(msg.image!)));
      else done(() => reject(new CardRenderError(msg.textError && msg.message ? msg.message : 'Không vẽ được ảnh, hãy kiểm tra ảnh và chữ')));
    });
    worker.once('error', () => done(() => reject(new CardRenderError('Không vẽ được ảnh lúc này, hãy thử lại'))));
    worker.once('exit', () => done(() => reject(new CardRenderError('Không vẽ được ảnh lúc này, hãy thử lại'))));
  });
}
