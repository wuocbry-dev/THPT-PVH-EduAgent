import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

// Bước 44 – dựng ảnh bìa từ TRANG 1 của tệp PDF (unpdf + @napi-rs/canvas) trong worker thread có hạn thời gian và giới
// hạn bộ nhớ, thu nhỏ còn khoảng COVER_WIDTH px, xuất JPEG. Không dựng được (tệp lỗi, quá lâu) → null; nơi gọi dùng ảnh
// thay thế ô li. Ảnh chỉ là dữ liệu nhị phân; nơi gọi tự quyết cất ở kho riêng tư (xem trước) hay kho công khai (đã duyệt).

export const COVER_WIDTH = 600;
const COVER_TIMEOUT_MS = 30_000;
const COVER_MEMORY_MB = 384;

const COVER_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const { renderPageAsImage } = await import(workerData.lib);
    const image = await renderPageAsImage(new Uint8Array(workerData.data), 1, {
      canvasImport: () => import(workerData.canvas),
      width: workerData.width,
      format: 'jpeg',
      quality: 0.82,
    });
    parentPort.postMessage({ ok: true, image });
  } catch (err) {
    parentPort.postMessage({ ok: false });
  }
})();
`;

let urls: { lib: string; canvas: string } | undefined;
const moduleUrls = () => {
  if (!urls) {
    const require = createRequire(import.meta.url);
    urls = { lib: pathToFileURL(require.resolve('unpdf')).href, canvas: pathToFileURL(require.resolve('@napi-rs/canvas')).href };
  }
  return urls;
};

export function renderPdfCover(buffer: Buffer, options: { timeoutMs?: number; width?: number } = {}): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      const data = new Uint8Array(buffer).buffer;
      worker = new Worker(COVER_WORKER, {
        eval: true,
        workerData: { ...moduleUrls(), data, width: options.width ?? COVER_WIDTH },
        transferList: [data],
        resourceLimits: { maxOldGenerationSizeMb: COVER_MEMORY_MB, maxYoungGenerationSizeMb: 64 },
        stdout: true,
        stderr: true,
      });
    } catch {
      resolve(null);
      return;
    }
    let settled = false;
    const done = (value: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => done(null), options.timeoutMs ?? COVER_TIMEOUT_MS);
    worker.once('message', (msg: { ok: boolean; image?: Uint8Array }) => {
      const image = msg.ok && msg.image ? Buffer.from(msg.image) : null;
      // JPEG hợp lệ (FF D8 FF), không rỗng.
      done(image && image.length > 100 && image[0] === 0xff && image[1] === 0xd8 ? image : null);
    });
    worker.once('error', () => done(null));
    worker.once('exit', () => done(null));
  });
}
