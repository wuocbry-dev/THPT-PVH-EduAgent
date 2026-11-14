import { Injectable, type OnModuleInit } from '@nestjs/common';
import { can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { BriefSourcesService } from '../brief-sources/brief-sources.service.js';
import { ScoresService } from './scores.service.js';

const UPCOMING_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// Bước 38: phần bản tin sáng do module điểm cung cấp. CHỈ tên đợt + hạn nhập (giáo viên, trong phạm vi phân công)
// và SỐ đề nghị điều chỉnh đang chờ (BGH): không giá trị điểm, không số ô trống, không tên học sinh.
// Bản tin không đưa phần này cho Claude; trên Telegram chỉ ghi số lượng kèm "xem trên web".
@Injectable()
export class ScoreBriefSource implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scores: ScoresService,
    private readonly sources: BriefSourcesService,
  ) {}

  onModuleInit(): void {
    this.sources.register((user, now) => this.facts(user, now));
  }

  async facts(user: AuthUser, now: Date) {
    const [scoreDeadlines, pendingAdjustments] = await Promise.all([this.deadlines(user, now), this.adjustments(user)]);
    return { scoreDeadlines, pendingAdjustments };
  }

  // Đợt đang có hiệu lực mà giáo viên được phân công, hạn nhập (riêng của đợt, không có thì hạn chung) trong 7 ngày tới.
  private async deadlines(user: AuthUser, now: Date) {
    if (!can(user, 'score:enter')) return null;
    const until = new Date(now.getTime() + UPCOMING_DAYS * DAY_MS);
    const mine = (await this.scores.list(user, {})).filter((a) => a.status === 'ACTIVE' && a.classes.length > 0);
    const general = await this.prisma.scoreDeadline.findMany({ where: { semesterId: { in: [...new Set(mine.map((a) => BigInt(a.semesterId)))] } } });
    return mine
      .map((a) => {
        const fallback = general.find((g) => g.semesterId.toString() === a.semesterId && g.type === a.type)?.deadline;
        const deadline = a.entryDeadline ? new Date(a.entryDeadline) : fallback;
        return deadline ? { name: `${a.subjectName} · ${a.code}`, deadline } : null;
      })
      .filter((d): d is { name: string; deadline: Date } => !!d && d.deadline > now && d.deadline <= until)
      .sort((x, y) => x.deadline.getTime() - y.deadline.getTime())
      .map((d) => ({ name: d.name, deadline: d.deadline.toISOString() }));
  }

  private async adjustments(user: AuthUser) {
    if (!can(user, 'assessment:manage')) return null;
    return this.prisma.scoreAdjustment.count({ where: { status: 'PENDING' } });
  }
}
