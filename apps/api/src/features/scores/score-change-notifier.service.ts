import { Injectable, Logger } from '@nestjs/common';
import { describeError } from '../../common/logging/log-format.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RedisService } from '../../infrastructure/queue/redis.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { semesterName } from '../../common/utils/semester-name.js';

// Học sinh–đợt yên đủ ngần này mới báo (lưới điểm tự lưu mỗi 2 giây: không báo theo từng lần lưu).
export const SCORE_CHANGE_QUIET_MS = 10 * 60_000;
const DAY_SEC = 24 * 60 * 60;

// Ngày theo giờ Việt Nam (yyyy-mm-dd) cho khoá "đã báo hôm nay".
const vnDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

// Xoá thành viên khỏi hàng chờ CHỈ KHI nó vẫn yên đủ lâu (không có lần sửa mới chen vào giữa lúc đọc và lúc xoá).
const TAKE_IF_QUIET = `
local s = redis.call('ZSCORE', KEYS[1], ARGV[1])
if s and tonumber(s) <= tonumber(ARGV[2]) then return redis.call('ZREM', KEYS[1], ARGV[1]) end
return 0`;

// Bước 37 (S5) – báo học sinh khi điểm ĐÃ CÔNG BỐ bị sửa. Thông báo chỉ ghi kênh `web` (không bao giờ Telegram) và KHÔNG
// kèm giá trị điểm.
//   - Sửa trong hạn (ScoresService.apply, lưới/Excel): ghi lần sửa gần nhất của từng học sinh–đợt vào một sorted set Redis;
//     lượt quét mỗi phút của bộ lập lịch (BullMQ) gửi các cặp đã yên SCORE_CHANGE_QUIET_MS; tối đa một thông báo mỗi
//     học sinh–đợt mỗi ngày (khoá Redis theo ngày giờ Việt Nam).
//   - Duyệt đề nghị điều chỉnh: gửi ngay (`sendNow`).
// Không có Redis (REDIS_URL trống): gửi ngay, không gom.
@Injectable()
export class ScoreChangeNotifier {
  private readonly logger = new Logger(ScoreChangeNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
  ) {}

  private get pendingKey(): string {
    return this.redis.key('score-change', 'pending');
  }

  // Gọi sau khi transaction ghi điểm đã xong, chỉ với lớp–đợt đã công bố. Lỗi chỉ ghi log (điểm đã lưu).
  async changed(assessmentId: bigint, studentIds: bigint[], now = Date.now()): Promise<void> {
    if (studentIds.length === 0) return;
    try {
      const client = this.redis.client;
      if (!client) {
        await this.send(assessmentId, studentIds, false, now);
        return;
      }
      await client.zadd(this.pendingKey, ...studentIds.flatMap((s) => [now, `${assessmentId}:${s}`]));
    } catch (err) {
      this.logger.warn(`Không ghi nhận được điểm vừa sửa: ${describeError(err)}`);
    }
  }

  // Duyệt điều chỉnh điểm: báo ngay (vẫn đánh dấu đã báo trong ngày để lần sửa trong hạn cùng ngày không báo lặp).
  async sendNow(assessmentId: bigint, studentId: bigint, now = Date.now()): Promise<void> {
    try {
      await this.redis.client?.zrem(this.pendingKey, `${assessmentId}:${studentId}`);
      await this.send(assessmentId, [studentId], true, now);
    } catch (err) {
      this.logger.warn(`Không báo được học sinh về điểm điều chỉnh: ${describeError(err)}`);
    }
  }

  // Lượt quét của bộ lập lịch: gửi các học sinh–đợt đã yên đủ lâu. Trả số thông báo đã gửi.
  async flushDue(now = Date.now()): Promise<number> {
    const client = this.redis.client;
    if (!client) return 0;
    const threshold = now - SCORE_CHANGE_QUIET_MS;
    const members = await client.zrangebyscore(this.pendingKey, '-inf', threshold, 'LIMIT', 0, 500);
    const byAssessment = new Map<string, bigint[]>();
    for (const m of members) {
      if (Number(await client.eval(TAKE_IF_QUIET, 1, this.pendingKey, m, threshold)) !== 1) continue;
      const [aid, sid] = m.split(':');
      byAssessment.set(aid, [...(byAssessment.get(aid) ?? []), BigInt(sid)]);
    }
    let sent = 0;
    for (const [aid, sids] of byAssessment) {
      try {
        sent += await this.send(BigInt(aid), sids, false, now);
      } catch (err) {
        this.logger.warn(`Không báo được học sinh về điểm đã sửa (đợt ${aid}): ${describeError(err)}`);
      }
    }
    return sent;
  }

  // `force`: gửi cả khi hôm nay đã báo (duyệt điều chỉnh). Không bao giờ kèm giá trị điểm.
  private async send(assessmentId: bigint, studentIds: bigint[], force: boolean, now: number): Promise<number> {
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: assessmentId },
      select: { code: true, subject: { select: { name: true } }, semester: { select: { number: true } } },
    });
    if (!assessment) return 0;
    const client = this.redis.client;
    const day = vnDay(now);
    const targets: bigint[] = [];
    for (const sid of studentIds) {
      if (!client) {
        targets.push(sid);
        continue;
      }
      const first = await client.set(this.redis.key('score-change', 'sent', day, assessmentId.toString(), sid.toString()), '1', 'EX', 2 * DAY_SEC, 'NX');
      if (first === 'OK' || force) targets.push(sid);
    }
    await this.notifications.notify(
      targets.map((userId) => ({
        userId,
        title: `Điểm môn ${assessment.subject.name} đã được cập nhật`,
        body: `Điểm đợt ${assessment.code} (${semesterName(assessment.semester)}) môn ${assessment.subject.name} của em vừa được cập nhật. Xem ở mục Điểm của em.`,
      })),
      'web',
    );
    return targets.length;
  }
}
