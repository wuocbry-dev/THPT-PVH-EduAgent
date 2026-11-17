import { ROLE_PERMISSIONS, ROLES, type Role } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { helpText, telegramCommandsFor, UNLINKED_COMMANDS, type TelegramCommand } from './telegram-commands.js';

const asRoles = (...roles: Role[]) => ({ roles, permissions: [...new Set(roles.flatMap((r) => ROLE_PERMISSIONS[r]))] });
const names = (commands: TelegramCommand[]) => commands.map((c) => c.command);
// Các lệnh /… liệt kê trong /help (mỗi dòng "/lệnh – …").
const helpCommands = (text: string) => text.split('\n').flatMap((line) => line.match(/^\/([a-z_]+) – /)?.[1] ?? []);

// Bảng mong đợi VIẾT TAY theo ROLE_PERMISSIONS của seed (đổi quyền vai trò thì phải sửa bảng này có chủ đích).
const EXPECTED: Record<Role, string[]> = {
  ADMIN: ['toi', 'status', 'huy', 'unlink', 'help'],
  PRINCIPAL: ['toi', 'status', 'deadline', 'huy', 'unlink', 'help'],
  EDITOR: ['toi', 'deadline', 'huy', 'unlink', 'help'],
  LIBRARIAN: ['toi', 'huy', 'unlink', 'help'],
  TEACHER: ['toi', 'deadline', 'huy', 'unlink', 'help'],
  STUDENT: ['toi', 'unlink', 'help'],
};

describe('telegram-commands: menu "/" và /help theo quyền', () => {
  it.each(ROLES)('%s: menu đúng bảng, /help liệt kê đúng các lệnh trên menu', (role) => {
    const user = asRoles(role);
    expect(names(telegramCommandsFor(user))).toEqual(EXPECTED[role]);
    expect(helpCommands(helpText(user))).toEqual(EXPECTED[role]);
  });

  it('/status chỉ khi có system:read, /deadline đúng phạm vi của listDeadlines (task:read:all hoặc task:read:own)', () => {
    for (const role of ROLES) {
      const user = asRoles(role);
      const menu = names(telegramCommandsFor(user));
      expect(menu.includes('status')).toBe(user.permissions.includes('system:read'));
      expect(menu.includes('deadline')).toBe(user.permissions.includes('task:read:all') || user.permissions.includes('task:read:own'));
    }
    // Chỉ có task:assign (không quyền đọc) thì listDeadlines từ chối → không có /deadline.
    expect(names(telegramCommandsFor({ roles: ['TEACHER'], permissions: ['task:assign'] }))).not.toContain('deadline');
  });

  it('xét theo quyền, không theo tên vai trò', () => {
    // Quản trị gỡ hết quyền của vai trò Giáo viên: menu không còn /deadline dù vẫn là "Giáo viên".
    expect(names(telegramCommandsFor({ roles: ['TEACHER'], permissions: [] }))).toEqual(['toi', 'huy', 'unlink', 'help']);
    // Thủ thư được cấp system:read thì có /status.
    expect(names(telegramCommandsFor({ roles: ['LIBRARIAN'], permissions: ['system:read'] }))).toContain('status');
  });

  it('nhiều vai trò: hợp quyền, thứ tự cố định', () => {
    expect(names(telegramCommandsFor(asRoles('TEACHER', 'ADMIN')))).toEqual(['toi', 'status', 'deadline', 'huy', 'unlink', 'help']);
  });

  it('học sinh: chỉ nhận hướng dẫn, không có lệnh hay gợi ý của Trợ lý AI', () => {
    const text = helpText(asRoles('STUDENT'));
    expect(text).not.toContain('trợ lý AI');
    expect(text).not.toContain('/huy');
    expect(text).not.toContain('Soạn bài');
    expect(text).toContain('Hỏi bài');
  });

  it('gợi ý nhắn tự do chỉ nêu việc người đó làm được', () => {
    const principal = helpText(asRoles('PRINCIPAL'));
    expect(principal).toContain('trợ lý AI');
    expect(principal).toContain('"đăng bài này"');
    expect(principal).toContain('Tài liệu PDF');
    expect(principal).toContain('lập kế hoạch');

    // Giáo viên soạn được nhưng không tự đăng: gửi duyệt.
    const teacher = helpText(asRoles('TEACHER'));
    expect(teacher).toContain('Soạn bài');
    expect(teacher).toContain('"gửi duyệt bài này"');
    expect(teacher).not.toContain('"đăng bài này"');

    // Quản trị và thủ thư không có quyền bài viết: không gợi ý soạn bài hay đính tài liệu vào bài.
    for (const role of ['ADMIN', 'LIBRARIAN'] as const) {
      const text = helpText(asRoles(role));
      expect(text).toContain('trợ lý AI');
      expect(text).not.toContain('Soạn bài');
      expect(text).not.toContain('Tài liệu PDF');
    }
  });

  it('lệnh và mô tả đúng giới hạn của Telegram (BotCommand)', () => {
    const all = [...UNLINKED_COMMANDS, ...ROLES.flatMap((r) => telegramCommandsFor(asRoles(r)))];
    for (const c of all) {
      expect(c.command).toMatch(/^[a-z0-9_]{1,32}$/);
      expect(c.description.length).toBeGreaterThan(0);
      expect(c.description.length).toBeLessThanOrEqual(256);
    }
    expect(names([...UNLINKED_COMMANDS])).toEqual(['start', 'link', 'help']);
  });
});
