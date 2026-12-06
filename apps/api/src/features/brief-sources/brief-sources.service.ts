import { Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../common/types/auth-user.js';

// Bước 38: dữ liệu bản tin sáng mà module khác cung cấp. Trường nào cũng chỉ là tên + hạn hoặc số lượng,
// KHÔNG bao giờ là giá trị điểm, số ô trống hay tên học sinh. `null` = người nhận không có quyền.
export interface BriefExtraFacts {
  scoreDeadlines: { name: string; deadline: string }[] | null;
  pendingAdjustments: number | null;
  // Bước 55: dịp sắp tới trong 7 ngày (chỉ tên + ngày YYYY-MM-DD), cho người có social:publish.
  upcomingOccasions: { name: string; date: string }[] | null;
}

export type BriefSource = (user: AuthUser, now: Date) => Promise<Partial<BriefExtraFacts>>;

// Sổ đăng ký nguồn dữ liệu bản tin. Module điểm tự đăng ký (giống setCancelPreviewer), nên agent chủ động
// (features/proactive, bị quét nguồn trong security.e2e-spec.ts) không import gì từ module điểm.
@Injectable()
export class BriefSourcesService {
  private readonly logger = new Logger(BriefSourcesService.name);
  private readonly sources: BriefSource[] = [];

  register(source: BriefSource): void {
    this.sources.push(source);
  }

  async collect(user: AuthUser, now: Date): Promise<BriefExtraFacts> {
    const facts: BriefExtraFacts = { scoreDeadlines: null, pendingAdjustments: null, upcomingOccasions: null };
    for (const source of this.sources) {
      try {
        Object.assign(facts, await source(user, now));
      } catch (err) {
        this.logger.warn(`Một nguồn dữ liệu bản tin bị lỗi, bỏ qua: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return facts;
  }
}
