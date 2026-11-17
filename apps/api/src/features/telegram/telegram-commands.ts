import { TELEGRAM_MAX_FILE_BYTES } from '@pvh/shared';
import {
  isStaffSubject,
  meetsRequirement,
  toolAllowed,
  type PermissionRequirement,
  type RuleSubject,
} from '../agent/agent-tool-rules.js';

// Bước 47 – menu lệnh "/" của bot và hướng dẫn /help theo QUYỀN THẬT của tài khoản đã liên kết (hàm thuần, unit test ở
// telegram-commands.spec.ts). Menu chỉ để không mời người dùng gọi lệnh họ không dùng được; lệnh gõ tay vẫn chạy và
// service vẫn assertPermission như cũ (hai lớp). Không bao giờ xét theo tên vai trò.

export const DEADLINE_HOURS = 48;

// Đúng kiểu BotCommand của Telegram: lệnh 1–32 ký tự [a-z0-9_], mô tả 1–256 ký tự.
export interface TelegramCommand {
  command: string;
  description: string;
}

// - `linked`: mọi chat đã liên kết (kể cả học sinh);
// - `staff`: nhân sự (bot chuyển tin tự do cho Trợ lý AI); học sinh chỉ nhận hướng dẫn nên không có;
// - quyền: đúng quyền service của lệnh đang kiểm.
type CommandRequirement = 'linked' | 'staff' | PermissionRequirement;

interface CommandRule {
  requires: CommandRequirement;
  // Chữ trên menu "/" (ngắn).
  description: string;
  // Dòng trong /help.
  help: string;
}

// Thứ tự trong bảng là thứ tự trên menu và trong /help.
const LINKED_COMMANDS = {
  toi: { requires: 'linked', description: 'Tài khoản đang liên kết', help: 'xem tài khoản đang liên kết (họ tên, vai trò)' },
  // SystemService.getStatus kiểm system:read.
  status: { requires: { anyOf: ['system:read'] }, description: 'Tình trạng hệ thống', help: 'tình trạng hệ thống' },
  // TasksService.listDeadlines: task:read:all (toàn trường) hoặc task:read:own (việc của mình).
  deadline: {
    requires: { anyOf: ['task:read:all', 'task:read:own'] },
    description: 'Việc sắp đến hạn và quá hạn',
    help: `công việc sắp đến hạn (${DEADLINE_HOURS} giờ tới) và quá hạn`,
  },
  // Bỏ bản nháp đang soạn với trợ lý và yêu cầu chờ xác nhận: chỉ có ở người được trò chuyện với Trợ lý AI.
  huy: {
    requires: 'staff',
    description: 'Bỏ bản nháp, huỷ yêu cầu chờ xác nhận',
    help: 'bỏ bản nháp đang soạn và huỷ các yêu cầu đang chờ xác nhận',
  },
  unlink: { requires: 'linked', description: 'Huỷ liên kết tài khoản', help: 'huỷ liên kết tài khoản' },
  help: { requires: 'linked', description: 'Xem hướng dẫn', help: 'xem lại hướng dẫn' },
} as const satisfies Record<string, CommandRule>;

export type LinkedCommandName = keyof typeof LINKED_COMMANDS;
export const LINKED_COMMAND_NAMES = Object.keys(LINKED_COMMANDS) as LinkedCommandName[];

// Menu mặc định của mọi chat riêng chưa liên kết (chat đã liên kết có menu riêng theo scope `chat`).
export const UNLINKED_COMMANDS: readonly TelegramCommand[] = [
  { command: 'start', description: 'Bắt đầu, xem cách liên kết tài khoản' },
  { command: 'link', description: 'Liên kết tài khoản: /link <mã 6 số>' },
  { command: 'help', description: 'Xem hướng dẫn' },
];

function allowed(user: RuleSubject, req: CommandRequirement): boolean {
  if (req === 'linked') return true;
  if (req === 'staff') return isStaffSubject(user);
  return meetsRequirement(user.permissions, req);
}

const commandNamesFor = (user: RuleSubject): LinkedCommandName[] =>
  LINKED_COMMAND_NAMES.filter((name) => allowed(user, LINKED_COMMANDS[name].requires));

// Menu "/" của chat đã liên kết.
export function telegramCommandsFor(user: RuleSubject): TelegramCommand[] {
  return commandNamesFor(user).map((command) => ({ command, description: LINKED_COMMANDS[command].description }));
}

const MB = TELEGRAM_MAX_FILE_BYTES / 1024 / 1024;

// Gợi ý nhắn tự do: chỉ việc người dùng làm được (theo bảng quy tắc tool của Trợ lý AI, bước 47).
function staffTips(user: RuleSubject): string[] {
  const tips = ['Hoặc nhắn tự do cho trợ lý AI, ví dụ: "Bạn giúp được tôi những việc gì?"'];
  if (toolAllowed(user, 'create_post_with_media')) {
    tips.push(
      'Soạn bài: gửi ảnh/video (chú thích ảnh sẽ thành chú thích trong bài), link YouTube, kèm nội dung, ví dụ "Viết bài về lễ khai giảng, kèm các ảnh này". Sửa bằng lời: "thêm bảng điểm vào bài vừa rồi", "đổi ảnh đại diện". ' +
        (toolAllowed(user, 'create_and_publish_post')
          ? 'Muốn đăng thì nhắn "đăng bài này"; trợ lý sẽ hỏi xác nhận trước khi đăng.'
          : 'Xong thì nhắn "gửi duyệt bài này".'),
    );
  }
  if (toolAllowed(user, 'read_document')) {
    tips.push(
      `Tài liệu PDF/Word/Excel/PowerPoint (tối đa ${MB} MB) được lưu RIÊNG TƯ: nhắn "viết bài tin từ tài liệu này" để trợ lý đọc và soạn bài nháp; muốn đính tệp vào bài thì nói "đính kèm vào bài" (tệp đính kèm là công khai).`,
    );
  }
  if (toolAllowed(user, 'propose_plan')) {
    tips.push('Việc gồm nhiều bước (ví dụ "tuần sau họp phụ huynh khối 10, lo giúp tôi"): trợ lý lập kế hoạch để bạn xác nhận một lần.');
  }
  return tips;
}

// Học sinh (và tài khoản không phải nhân sự): bot chỉ gửi thông báo và trả lời hướng dẫn, không nhận lệnh hay câu hỏi.
function guidanceOnly(user: RuleSubject): string[] {
  return [
    'Bot gửi thông báo của nhà trường tới chat này; bot không nhận câu hỏi hay yêu cầu khác.',
    ...(user.roles.includes('STUDENT') ? ['Muốn hỏi bài, em dùng mục “Hỏi bài” trong cổng học sinh trên web.'] : []),
  ];
}

// Hướng dẫn /help (cũng gửi sau khi liên kết, /start, lệnh lạ): đúng các lệnh trên menu của người đó.
export function helpText(user: RuleSubject): string {
  return [
    'Các lệnh:',
    ...commandNamesFor(user).map((name) => `/${name} – ${LINKED_COMMANDS[name].help}`),
    '',
    ...(isStaffSubject(user) ? staffTips(user) : guidanceOnly(user)),
  ].join('\n');
}
