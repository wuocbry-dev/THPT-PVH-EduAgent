import { describe, expect, it } from 'vitest';
import { hostMatches, isBlockedIp, normalizeDomain, sourceFor } from './source-rules.js';

const sources = [
  { id: 1n, domain: 'moet.gov.vn', enabled: true },
  { id: 2n, domain: 'hcm.edu.vn', enabled: false },
  { id: 3n, domain: 'xn--bcher-kva.example', enabled: true },
  { id: 4n, domain: 'bo.localhost', enabled: true },
];

describe('sourceFor', () => {
  it('nhận đúng tên miền và tên miền con qua https', () => {
    const a = sourceFor('https://moet.gov.vn/van-ban/a.pdf', sources);
    expect(a.ok && a.source.id).toBe(1n);
    const b = sourceFor('https://thi.moet.gov.vn/de-thi', sources);
    expect(b.ok && b.source.id).toBe(1n);
    expect(sourceFor('https://MOET.gov.vn./x', sources).ok).toBe(true);
    expect(sourceFor('https://moet.gov.vn:443/x', sources).ok).toBe(true);
  });

  it('không khớp chuỗi con hay tên miền giả', () => {
    expect(sourceFor('https://evilmoet.gov.vn/x', sources).ok).toBe(false);
    expect(sourceFor('https://moet.gov.vn.evil.com/x', sources).ok).toBe(false);
    expect(sourceFor('https://evil.com/moet.gov.vn', sources).ok).toBe(false);
  });

  it('từ chối http, cổng lạ, thông tin đăng nhập, IP viết trực tiếp', () => {
    expect(sourceFor('http://moet.gov.vn/x', sources)).toMatchObject({ ok: false, reason: 'Chỉ nhận địa chỉ https' });
    expect(sourceFor('https://moet.gov.vn:8443/x', sources)).toMatchObject({ ok: false, reason: 'Không nhận cổng lạ' });
    expect(sourceFor('https://user:pass@moet.gov.vn/x', sources)).toMatchObject({ ok: false });
    expect(sourceFor('https://moet.gov.vn@evil.com/x', sources).ok).toBe(false);
    expect(sourceFor('https://127.0.0.1/x', sources)).toMatchObject({ ok: false, reason: 'Không nhận địa chỉ IP viết trực tiếp' });
    expect(sourceFor('https://[::1]/x', sources).ok).toBe(false);
    expect(sourceFor('https://2130706433/x', sources).ok).toBe(false); // 127.0.0.1 dạng số
    expect(sourceFor('ftp://moet.gov.vn/x', sources).ok).toBe(false);
    expect(sourceFor('không phải url', sources).ok).toBe(false);
  });

  it('từ chối punycode/Unicode giả mạo, nhận punycode của chính nguồn', () => {
    expect(sourceFor('https://mоet.gov.vn/x', sources).ok).toBe(false); // chữ "о" Kirin
    expect(sourceFor('https://xn--mt-xyz.moet.gov.vn/x', sources)).toMatchObject({ ok: false });
    expect(sourceFor('https://xn--bcher-kva.example/x', sources).ok).toBe(true);
  });

  it('nguồn đang tắt bị từ chối', () => {
    expect(sourceFor('https://hcm.edu.vn/x', sources)).toMatchObject({ ok: false, reason: 'Nguồn này đang tắt' });
  });

  it('chỉ khi bật cờ thử nghiệm mới nhận https://*.localhost với cổng bất kỳ (vẫn không nhận http)', () => {
    expect(sourceFor('https://bo.localhost:4321/x', sources).ok).toBe(false);
    expect(sourceFor('https://bo.localhost:4321/x', sources, { testLoopback: true }).ok).toBe(true);
    expect(sourceFor('http://bo.localhost:4321/x', sources, { testLoopback: true }).ok).toBe(false);
    expect(sourceFor('https://moet.gov.vn:4321/x', sources, { testLoopback: true }).ok).toBe(false);
  });
});

describe('normalizeDomain, hostMatches', () => {
  it('chuẩn hoá tên miền nguồn', () => {
    expect(normalizeDomain(' MOET.gov.vn. ')).toBe('moet.gov.vn');
    expect(normalizeDomain('https://moet.gov.vn')).toBeNull();
    expect(normalizeDomain('moet.gov.vn/x')).toBeNull();
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('10.0.0.1')).toBeNull();
    expect(normalizeDomain('bộ.vn')).toBeNull();
  });

  it('khớp tên miền con theo nhãn', () => {
    expect(hostMatches('a.b.moet.gov.vn', 'moet.gov.vn')).toBe(true);
    expect(hostMatches('amoet.gov.vn', 'moet.gov.vn')).toBe(false);
  });
});

describe('isBlockedIp', () => {
  it('chặn IPv4 nội bộ, loopback, link-local, dải đặc biệt', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255']) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '203.162.4.190', '172.32.0.1', '1.1.1.1']) expect(isBlockedIp(ip), ip).toBe(false);
  });

  it('chặn IPv6 nội bộ và IPv4 nằm trong IPv6', () => {
    for (const ip of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::1', '2001:db8::1']) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
    for (const ip of ['2001:4860:4860::8888', '::ffff:8.8.8.8', '2404:6800:4005:80a::200e']) expect(isBlockedIp(ip), ip).toBe(false);
  });

  it('địa chỉ không hợp lệ coi như bị chặn', () => {
    expect(isBlockedIp('abc')).toBe(true);
    expect(isBlockedIp('1:2:3')).toBe(true);
  });
});
