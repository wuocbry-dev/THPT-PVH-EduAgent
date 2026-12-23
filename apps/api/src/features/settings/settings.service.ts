import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  HERO_VIDEO_MAX_BYTES,
  HERO_VIDEO_TOO_BIG,
  SETTING_KEYS,
  SETTING_META,
  type SettingDto,
  type SettingKey,
} from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { Env } from '../../config/env.validation.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RevalidateService } from '../../infrastructure/revalidate/revalidate.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { findPublishedImage, findPublishedMedia } from '../public-site/published-image.js';
import type { UpdateSettingsInput } from './dto/settings.dto.js';
import { isSchoolKey, SCHOOL_COLUMNS, schoolSettings } from './school-info.js';

// F17 – cấu hình hệ thống (bảng system_settings). Xem: system:read (ADMIN, BGH); sửa: chỉ setting:manage (ADMIN).
// Chỉ các khóa trong SETTING_KEYS; API key và bí mật không bao giờ lưu ở đây (nằm trong .env).
@Injectable()
export class SettingsService {
  private readonly backupEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly revalidate: RevalidateService,
    private readonly queue: QueueService,
    config: ConfigService<Env, true>,
  ) {
    this.backupEnabled = config.get('BACKUP_ENABLED', { infer: true });
  }

  async list(user: AuthUser): Promise<SettingDto[]> {
    assertPermission(user, 'system:read');
    return this.read();
  }

  async update(
    user: AuthUser,
    input: UpdateSettingsInput,
    ip?: string,
  ): Promise<SettingDto[]> {
    assertPermission(user, 'setting:manage');
    // Ảnh banner trang chủ: ảnh tải riêng cho banner hoặc ảnh đã công khai trong một bài đã đăng (không lộ ảnh của bài nháp).
    const hero = input['site.hero_media_id'];
    if (hero && !(await findPublishedImage(this.prisma, hero))) {
      throw new BadRequestException('Ảnh banner phải là ảnh tải lên cho banner hoặc nằm trong một bài đã đăng. Hãy chọn ảnh khác trong danh sách.');
    }
    // Bước 49: video banner – video READY trong một bài đã đăng, đủ nhẹ để tự phát.
    const video = input['site.hero_video_id'];
    if (video) {
      const found = await findPublishedMedia(this.prisma, video, 'VIDEO');
      if (!found) throw new BadRequestException('Video banner phải là video tải lên cho banner hoặc nằm trong một bài đã đăng. Hãy chọn video khác trong danh sách.');
      if (found.size > HERO_VIDEO_MAX_BYTES) throw new BadRequestException(HERO_VIDEO_TOO_BIG);
    }
    const current = new Map((await this.storedRows()).map((row) => [row.key, row.value]));

    const changes: Record<string, { from: string | null; to: string | null }> = {};
    for (const key of SETTING_KEYS) {
      const value = input[key];
      if (value === undefined) continue;
      const from = current.get(key) ?? null;
      // Chuỗi rỗng = xóa cấu hình (schema chỉ cho phép với khóa optional).
      const to = value === '' ? null : value;
      if (from === to) continue;
      changes[key] = { from, to };
      if (isSchoolKey(key)) {
        const column = SCHOOL_COLUMNS[key];
        const data = { [column]: to, updatedBy: BigInt(user.id) };
        await this.prisma.schoolProfile.upsert({ where: { id: 1 }, update: data, create: { id: 1, name: SETTING_META['school.name'].defaultValue, ...data } });
      } else if (to === null) {
        await this.prisma.systemSetting.deleteMany({ where: { key } });
      } else {
        await this.prisma.systemSetting.upsert({
          where: { key },
          update: { value: to, updatedBy: BigInt(user.id) },
          create: { key, value: to, updatedBy: BigInt(user.id) },
        });
      }
    }

    if (Object.keys(changes).length > 0) {
      await this.audit.record({
        userId: user.id,
        channel: 'web',
        action: 'setting.update',
        targetType: 'setting',
        params: { changes },
        ok: true,
        ip,
      });
      // Tên trường, địa chỉ, điện thoại... hiển thị trên website công khai (cache tag "settings").
      await this.revalidate.revalidate('settings');
      // A09: đổi giờ gửi báo cáo ngày thì đăng ký lại lịch ngay, không cần khởi động lại máy chủ.
      if (changes['report.daily_time']) {
        await this.queue.scheduleDailyReport(await this.effective('report.daily_time'));
      }
      // Bước 32: đổi giờ sao lưu thì đăng ký lại lịch ngay.
      if (changes['backup.time']) {
        await this.queue.scheduleBackup(await this.effective('backup.time'), this.backupEnabled);
      }
    }
    return this.read();
  }

  // Giá trị đang có hiệu lực của một khóa: giá trị đã lưu, chưa lưu thì dùng mặc định.
  async effective(key: SettingKey): Promise<string> {
    if (isSchoolKey(key)) return (await schoolSettings(this.prisma)).find((r) => r.key === key)?.value ?? SETTING_META[key].defaultValue;
    const row = await this.prisma.systemSetting.findUnique({ where: { key } });
    return row?.value ?? SETTING_META[key].defaultValue;
  }

  // Mọi khoá đã lưu: system_settings cộng thông tin trường ở school_profile.
  private async storedRows() {
    const [rows, school] = await Promise.all([
      this.prisma.systemSetting.findMany({ where: { key: { in: [...SETTING_KEYS] } }, include: { updater: { select: { fullName: true } } } }),
      schoolSettings(this.prisma),
    ]);
    return [...rows, ...school];
  }

  private async read(): Promise<SettingDto[]> {
    const rows = await this.storedRows();
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return SETTING_KEYS.map((key: SettingKey) => {
      const row = byKey.get(key);
      const meta = SETTING_META[key];
      return {
        key,
        label: meta.label,
        description: meta.description,
        input: meta.input,
        ...(meta.options ? { options: meta.options } : {}),
        optional: meta.optional,
        defaultValue: meta.defaultValue,
        value: row?.value ?? null,
        updatedAt: row?.updatedAt.toISOString() ?? null,
        updatedByName: row?.updater?.fullName ?? null,
      };
    });
  }
}
