// Telegram từ chối nút URL trỏ tới localhost/IP nội bộ: chỉ dùng nút khi địa chỉ là https công khai.
export function isPublicHttps(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host === '::1' || host.startsWith('[')) return false;
    return host.includes('.');
  } catch {
    return false;
  }
}
