import { Worker } from 'node:worker_threads';
import type { SolverInput, SolverResult } from './timetable-solver.js';

// Bước 40 – chạy bộ xếp lịch trong worker_threads (không trên luồng chính của API). Worker nạp đúng tệp bộ xếp bên cạnh
// tệp này: bản build là .js; khi chạy mã nguồn (test) là .ts – Node 24 tự bỏ kiểu (bộ xếp không import gì lúc chạy).
// Huỷ = terminate worker. Quá hạn (thời gian tối đa của bộ xếp + 20 giây) cũng terminate và báo lỗi.

const WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData.solverUrl).then((m) => {
  const result = m.solve(workerData.input, {
    onProgress: (percent, placed, total) => parentPort.postMessage({ type: 'progress', percent, placed, total }),
  });
  parentPort.postMessage({ type: 'done', result });
}).catch((err) => parentPort.postMessage({ type: 'error', message: String((err && err.message) || err) }));
`;

const solverUrl = () => {
  const ext = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
  return new URL(`./timetable-solver${ext}`, import.meta.url).href;
};

export class SolverCancelled extends Error {
  constructor() {
    super('Đã huỷ lần gợi ý xếp lịch');
  }
}

export interface SolverRun {
  promise: Promise<SolverResult>;
  cancel: () => Promise<void>;
}

export function runSolver(input: SolverInput, onProgress: (percent: number, placed: number, total: number) => void): SolverRun {
  const worker = new Worker(WORKER_CODE, {
    eval: true,
    workerData: { solverUrl: solverUrl(), input },
    resourceLimits: { maxOldGenerationSizeMb: 512 },
    stdout: true,
    stderr: true,
  });
  let settled = false;
  let cancelRun: () => void = () => undefined;
  const promise = new Promise<SolverResult>((resolve, reject) => {
    const timer = setTimeout(() => finish(() => reject(new Error('Bộ xếp chạy quá thời gian cho phép'))), input.timeLimitMs + 20_000);
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    worker.on('message', (msg: { type: string; percent?: number; placed?: number; total?: number; result?: SolverResult; message?: string }) => {
      if (msg.type === 'progress') onProgress(msg.percent ?? 0, msg.placed ?? 0, msg.total ?? 0);
      else if (msg.type === 'done' && msg.result) finish(() => resolve(msg.result!));
      else if (msg.type === 'error') finish(() => reject(new Error(`Bộ xếp gặp lỗi: ${msg.message ?? ''}`)));
    });
    worker.once('error', (err) => finish(() => reject(err)));
    worker.once('exit', () => finish(() => reject(new Error('Đã dừng bộ xếp'))));
    cancelRun = () => finish(() => reject(new SolverCancelled()));
  });
  return {
    promise,
    cancel: async () => {
      cancelRun();
      await worker.terminate();
    },
  };
}
