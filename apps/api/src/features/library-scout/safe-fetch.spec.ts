import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { safeFetch, SafeFetchError } from './safe-fetch.js';

// Máy chủ giả ở 127.0.0.1; tên miền nguồn *.localhost chỉ dùng được khi bật testLoopback.
let server: Server;
let port = 0;
const sources = [
  { id: 1n, domain: 'bo.localhost', enabled: true },
  { id: 2n, domain: 'moet.gov.vn', enabled: true },
];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === '/ok') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>Xin chào</p>');
    if (url === '/hop1') return res.writeHead(302, { location: '/ok' }).end();
    if (url === '/to-ip') return res.writeHead(302, { location: `https://127.0.0.1:${port}/ok` }).end();
    if (url === '/to-other') return res.writeHead(302, { location: `https://evil.localhost:${port}/ok` }).end();
    if (url === '/to-http') return res.writeHead(302, { location: `http://bo.localhost:${port}/ok` }).end();
    if (url === '/loop') return res.writeHead(302, { location: '/loop' }).end();
    if (url === '/big') return res.writeHead(200, { 'content-type': 'application/pdf' }).end(Buffer.alloc(5000));
    if (url === '/slow') return void setTimeout(() => res.end('x'), 2000);
    if (url === '/cookie') return res.writeHead(200).end(String(req.headers.cookie ?? 'none') + '|' + String(req.headers['user-agent']));
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

const base = () => `https://bo.localhost:${port}`;
const opts = { sources, maxBytes: 1_000_000, testLoopback: true };

describe('safeFetch', () => {
  it('tải được trang của nguồn và theo chuyển hướng trong nguồn', async () => {
    const res = await safeFetch(`${base()}/hop1`, opts);
    expect(res.status).toBe(200);
    expect(res.url).toBe(`${base()}/ok`);
    expect(res.body.toString()).toContain('Xin chào');
    expect(res.source.id).toBe(1n);
  });

  it('kiểm lại sau MỖI chuyển hướng: IP viết trực tiếp, tên miền lạ bị chặn', async () => {
    await expect(safeFetch(`${base()}/to-ip`, opts)).rejects.toMatchObject({ code: 'blocked' });
    await expect(safeFetch(`${base()}/to-other`, opts)).rejects.toMatchObject({ code: 'blocked' });
    await expect(safeFetch(`${base()}/to-http`, opts)).rejects.toMatchObject({ code: 'blocked' });
  });

  it('tối đa 3 chuyển hướng', async () => {
    await expect(safeFetch(`${base()}/loop`, opts)).rejects.toMatchObject({ code: 'redirects' });
  });

  it('vượt dung lượng, quá thời gian', async () => {
    await expect(safeFetch(`${base()}/big`, { ...opts, maxBytes: 1000 })).rejects.toMatchObject({ code: 'too_large' });
    await expect(safeFetch(`${base()}/slow`, { ...opts, timeoutMs: 300 })).rejects.toMatchObject({ code: 'timeout' });
  });

  it('không gửi cookie; User-Agent chung của trường', async () => {
    const res = await safeFetch(`${base()}/cookie`, opts);
    expect(res.body.toString()).toMatch(/^none\|PVH-ThuVienSo/);
  });

  it('không bật cờ thử nghiệm thì *.localhost (cổng lạ) bị từ chối', async () => {
    await expect(safeFetch(`${base()}/ok`, { ...opts, testLoopback: false })).rejects.toBeInstanceOf(SafeFetchError);
  });

  it('tên miền nguồn trỏ tới IP nội bộ bị chặn trước khi kết nối', async () => {
    for (const address of ['10.0.0.5', '169.254.169.254', '::1', '::ffff:192.168.0.1']) {
      const resolve = async () => [{ address, family: address.includes(':') ? 6 : 4 }];
      await expect(safeFetch('https://moet.gov.vn/x', { ...opts, testLoopback: false, resolve }), address).rejects.toMatchObject({ code: 'blocked' });
    }
    // Một địa chỉ nội bộ lẫn trong kết quả DNS là đủ để chặn.
    const mixed = async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ];
    await expect(safeFetch('https://moet.gov.vn/x', { ...opts, testLoopback: false, resolve: mixed })).rejects.toMatchObject({ code: 'blocked' });
  });
});
