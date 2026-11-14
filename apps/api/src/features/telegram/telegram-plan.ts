import type { AgentActionDto, PlanStepStatus } from '@pvh/shared';
import { InlineKeyboard } from 'grammy';
import { defang } from '../../common/utils/defang.js';

// Bước 39 – thẻ kế hoạch nhiều bước trên Telegram (văn bản thuần, không parse_mode). Mọi chữ do người dùng/agent soạn
// (tiêu đề, mô tả bước, lý do lỗi) đi qua defang(); chỉ liên kết do hệ thống dựng (trang quản lý trên web) giữ nguyên.
// Nút: pl:t:<id>:<bước> bỏ chọn/chọn lại một bước (chỉ khi còn chờ), aa:c:<id> Thực hiện, aa:x:<id> Huỷ.

const ICON: Record<PlanStepStatus, string> = { DONE: '✅', FAILED: '⚠️', SKIPPED: '➖', NOT_RUN: '⏸', PENDING: '•' };
const TOGGLES_PER_ROW = 4;

export function planCardText(action: AgentActionDto): string {
  const steps = action.steps ?? [];
  const lines = steps.map((s) => `${s.selected ? '☑' : '☐'} ${s.position}. ${defang(s.description)}`);
  return [
    `📋 Cần xác nhận: ${defang(action.description)}`,
    '',
    ...lines,
    '',
    'Đọc kỹ từng bước (đối tượng, số người nhận, giờ gửi). Bấm số bước để bỏ chọn/chọn lại rồi bấm "Thực hiện". Yêu cầu hết hạn sau 10 phút.',
  ].join('\n');
}

export function planKeyboard(action: AgentActionDto): InlineKeyboard {
  const steps = action.steps ?? [];
  const keyboard = new InlineKeyboard();
  steps.forEach((s, i) => {
    keyboard.text(`${s.selected ? '☑' : '☐'} ${s.position}`, `pl:t:${action.id}:${s.position}`);
    if ((i + 1) % TOGGLES_PER_ROW === 0) keyboard.row();
  });
  if (steps.length % TOGGLES_PER_ROW !== 0) keyboard.row();
  const chosen = steps.filter((s) => s.selected).length;
  return keyboard.text(`✅ Thực hiện (${chosen} bước)`, `aa:c:${action.id}`).text('❌ Huỷ', `aa:x:${action.id}`);
}

// Kết quả sau khi chạy: từng bước một dòng, kèm liên kết tới thứ đã tạo.
export function planResultText(action: AgentActionDto): string {
  const steps = action.steps ?? [];
  const done = steps.filter((s) => s.status === 'DONE').length;
  const failed = steps.find((s) => s.status === 'FAILED');
  const head =
    action.status === 'RUNNING'
      ? `⏳ Kế hoạch đang chạy: ${defang(action.description)}`
      : failed
        ? `⚠️ Kế hoạch dừng ở bước ${failed.position}: đã xong ${done} bước, các bước sau không chạy. Những thứ đã tạo vẫn giữ nguyên.`
        : `✅ Đã thực hiện xong ${done} bước của ${defang(action.description)}`;
  const lines = steps.map(
    (s) => `${ICON[s.status]} ${s.position}. ${defang(s.resultMessage ?? s.description)}${s.link ? `\n   ${s.link}` : ''}`,
  );
  return [head, ...lines].join('\n');
}
