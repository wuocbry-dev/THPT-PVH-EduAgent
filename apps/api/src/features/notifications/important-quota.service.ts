import { ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { ImportantQuotaDto } from '@pvh/shared';
import { can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { SettingsService } from '../settings/settings.service.js';

const WEEK_SEC = 7 * 24 * 3600;

// Bước 43 – ai được đánh dấu "quan trọng" (thông báo và sự kiện dùng CHUNG một giới hạn):
//   BGH (announcement:manage) – mọi đối tượng, không giới hạn;
//   giáo viên (announcement:send) – chỉ đối tượng mình được gửi (kiểm ở resolveTarget), tối đa
//     `notify.teacher_important_per_week` lần mỗi 7 ngày; chỉ trừ lượt khi LƯU THÀNH CÔNG (400/403 không trừ);
//   người khác – 403.
@Injectable()
export class ImportantQuotaService {
  constructor(
    private readonly limits: RateLimitService,
    private readonly settings: SettingsService,
  ) {}

  async quota(user: AuthUser): Promise<ImportantQuotaDto> {
    if (can(user, 'announcement:manage')) return { unlimited: true, limit: 0, remaining: 0 };
    const limit = Number(await this.settings.effective('notify.teacher_important_per_week'));
    if (!can(user, 'announcement:send')) return { unlimited: false, limit, remaining: 0 };
    const used = (await this.limits.peek('important-mark', user.id)).count;
    return { unlimited: false, limit, remaining: Math.max(0, limit - used) };
  }

  // Gọi TRƯỚC khi lưu (sau khi đã kiểm quyền gửi và đối tượng).
  async assertCanMark(user: AuthUser): Promise<void> {
    if (can(user, 'announcement:manage')) return;
    if (!can(user, 'announcement:send')) throw new ForbiddenException('Bạn không có quyền đánh dấu quan trọng');
    const q = await this.quota(user);
    if (q.remaining <= 0) {
      throw new HttpException(`Bạn đã dùng hết ${q.limit} lần đánh dấu quan trọng trong tuần. Thử lại sau vài ngày hoặc nhờ Ban giám hiệu gửi.`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  // Gọi SAU khi lưu thành công.
  async consume(user: AuthUser): Promise<void> {
    if (can(user, 'announcement:manage')) return;
    await this.limits.increment('important-mark', user.id, WEEK_SEC);
  }
}
