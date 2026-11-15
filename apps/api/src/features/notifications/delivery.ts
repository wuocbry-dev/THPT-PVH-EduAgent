import type { DeliveryChannel } from '@pvh/shared';

// Bước 38: kênh thật của một tin gửi tự động. auto = Telegram nếu đã liên kết, không thì web;
// chọn Telegram mà chưa liên kết thì vẫn ghi vào hộp thông báo web (không mất tin).
// Bước 43: email = hộp thông báo web (nơi gọi xếp thêm email tóm tắt riêng, xem `wantsEmail`).
export function resolveDelivery(channel: DeliveryChannel, telegramLinked: boolean): 'telegram' | 'web' {
  if (channel === 'web' || channel === 'email') return 'web';
  return telegramLinked ? 'telegram' : 'web';
}

export const wantsEmail = (channel: DeliveryChannel): boolean => channel === 'email';
