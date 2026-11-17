import { PERMISSIONS, ROLE_PERMISSIONS, ROLES, type Role } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOL_NAMES, allowedToolNames } from '../agent-tool-rules.js';
import { CAPABILITY_BLOCK_MAX, capabilityBlock, rolesAbleTo } from './capabilities.js';

const subject = (role: Role) => ({ roles: [role], permissions: [...ROLE_PERMISSIONS[role]] });
const blockFor = (role: Role) => capabilityBlock(subject(role), allowedToolNames(subject(role)));
const STAFF = ROLES.filter((r) => r !== 'STUDENT');

describe('khối "Bạn giúp được gì" (bước 47)', () => {
  it.each(STAFF)('%s: ≤ 700 ký tự, không tên tool, không tên quyền kỹ thuật, không đường dẫn tệp', (role) => {
    const block = blockFor(role);
    expect(block.length).toBeLessThanOrEqual(CAPABILITY_BLOCK_MAX);
    for (const name of AGENT_TOOL_NAMES) expect(block, name).not.toContain(name);
    // Đúng danh sách quyền ở shared (không dùng regex chữ:chữ – dễ bắt nhầm "https:" hay giờ "08:30").
    for (const p of PERMISSIONS) expect(block, p).not.toContain(p);
    expect(block).not.toMatch(/src\/|\.ts\b|CLAUDE\.md/);
  });

  it('chỉ có tên vai trò, không bao giờ tên người (khối không nhận tên người dùng)', () => {
    const block = capabilityBlock({ roles: ['TEACHER'], permissions: [...ROLE_PERMISSIONS.TEACHER] }, allowedToolNames(subject('TEACHER')));
    expect(block).not.toMatch(/Nguyễn|Trần|Lê |thầy |cô /);
    expect(block).toContain('Ban giám hiệu');
  });

  it('giáo viên: soạn bài, thông báo, lịch dạy; không làm được nêu rõ vai trò làm được (kể cả tạo sự kiện)', () => {
    const block = blockFor('TEACHER');
    expect(block).toContain('- Bài viết: tra bài; soạn, sửa nháp của mình, gửi duyệt');
    expect(block).toContain('- Thông báo: gửi trong phạm vi được phép.');
    expect(block).toContain('- Thời khoá biểu: xem lịch dạy của bạn.');
    expect(block).toContain('KHÔNG LÀM ĐƯỢC (vai trò làm được):');
    expect(block).toContain('- Duyệt, đăng, hẹn giờ hoặc gỡ bài: Ban giám hiệu hoặc Biên tập viên.');
    expect(block).toContain('- Tạo sự kiện trên lịch: Ban giám hiệu hoặc Biên tập viên.');
    expect(block).toContain('- Giao việc, nhắc việc: Ban giám hiệu.');
    expect(block).toContain('- Sắp người dạy thay: Ban giám hiệu.');
    expect(block).not.toContain('Đăng bài (bấm xác nhận)');
    expect(block).not.toContain('- Soạn bài viết:');
  });

  it('biên tập: đăng bài và tạo sự kiện được; không gửi thông báo, không giao việc', () => {
    const block = blockFor('EDITOR');
    expect(block).toContain('- Đăng bài (bấm xác nhận): duyệt, đăng, hẹn giờ; dời giờ; gỡ bài; viết và đăng luôn.');
    expect(block).toContain('tạo sự kiện trên lịch');
    expect(block).toContain('- Gửi thông báo: Ban giám hiệu hoặc Giáo viên.');
    expect(block).toContain('- Giao việc, nhắc việc: Ban giám hiệu.');
    expect(block).not.toContain('- Tạo sự kiện trên lịch:');
  });

  it('ADMIN và thủ thư: không ghi như thể xem được thời khoá biểu; không làm được việc nghiệp vụ', () => {
    for (const role of ['ADMIN', 'LIBRARIAN'] as const) {
      const block = blockFor(role);
      expect(block, role).not.toContain('Thời khoá biểu');
      expect(block, role).not.toContain('lịch dạy');
      expect(block, role).toContain('tìm tài liệu Thư viện số');
      expect(block, role).toContain('- Soạn bài viết: Ban giám hiệu, Biên tập viên hoặc Giáo viên.');
      expect(block, role).toContain('- Tạo sự kiện trên lịch: Ban giám hiệu hoặc Biên tập viên.');
    }
    expect(blockFor('ADMIN')).toContain('xem tình trạng hệ thống');
    expect(blockFor('LIBRARIAN')).not.toContain('tình trạng hệ thống');
  });

  it('BGH: làm được gần đủ, không có phần "không làm được"', () => {
    const block = blockFor('PRINCIPAL');
    for (const line of ['- Bài viết:', '- Đăng bài (bấm xác nhận):', '- Công việc:', '- Thông báo:', '- Kế hoạch:', '- Thời khoá biểu: xem toàn trường', '- Khác:']) {
      expect(block).toContain(line);
    }
    expect(block).toContain('ghi nghỉ, xếp dạy thay');
    expect(block).not.toContain('KHÔNG LÀM ĐƯỢC');
  });

  it('chỉ ghi việc của tool THẬT SỰ được đưa (vd. tắt nhóm xác nhận 2 bước thì không còn dòng Đăng bài)', () => {
    const s = subject('EDITOR');
    const block = capabilityBlock(s, allowedToolNames(s).filter((n) => !['approve_post', 'schedule_post', 'reschedule_post', 'unpublish_post', 'create_and_publish_post', 'propose_plan'].includes(n)));
    expect(block).not.toContain('Đăng bài (bấm xác nhận)');
    expect(block).not.toContain('- Kế hoạch:');
    expect(capabilityBlock(s, ['tool_la'])).toContain('- Chỉ trả lời, hướng dẫn dùng trang web.');
  });

  it('vai trò làm được tính từ ROLE_PERMISSIONS', () => {
    expect(rolesAbleTo({ anyOf: ['post:create'] })).toBe('Ban giám hiệu, Biên tập viên hoặc Giáo viên');
    expect(rolesAbleTo({ anyOf: ['task:assign'] })).toBe('Ban giám hiệu');
    expect(rolesAbleTo({ anyOf: ['system:read'] })).toBe('Quản trị hệ thống hoặc Ban giám hiệu');
  });
});
