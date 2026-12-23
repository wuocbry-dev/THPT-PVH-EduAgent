// Tên hàng đợi BullMQ của bộ lập lịch (A05, A06, A09).
export const PUBLISH_QUEUE = 'publish-post';
export const DEADLINE_QUEUE = 'deadline-reminder';
export const REPORT_QUEUE = 'daily-report';
export const AGENT_ACTION_QUEUE = 'agent-action';
export const MEDIA_QUEUE = 'media-cleanup';
export const MONITOR_QUEUE = 'monitoring'; // bước 26: kiểm tra sức khoẻ, đo dung lượng kho, dọn dữ liệu giám sát
export const AGENT_QUEUE = 'agent'; // bước 38: agent chủ động (bản tin sáng, chẩn đoán cảnh báo, tác vụ định kỳ)
export const TIMETABLE_QUEUE = 'timetable'; // bước 40: gợi ý xếp thời khoá biểu (concurrency 1, bộ xếp chạy trong worker_threads)
export const LIBRARY_INDEX_QUEUE = 'library-index'; // bước 41: lập chỉ mục chữ tài liệu PDF cho Trợ lý học tập (concurrency 1)
export const MAIL_QUEUE = 'mail'; // bước 43: gửi dần email thông báo (concurrency 1, theo trần phút/ngày)
export const LIBRARY_SCOUT_QUEUE = 'library-scout'; // bước 44: trợ lý tìm tài liệu, theo dõi tài liệu đã đăng (concurrency 1)
export const SOCIAL_QUEUE = 'social'; // bước 54: đăng bài mạng xã hội đúng giờ + quét bù mỗi phút (concurrency 1)

export const QUEUE_NAMES = [
  PUBLISH_QUEUE,
  DEADLINE_QUEUE,
  REPORT_QUEUE,
  AGENT_ACTION_QUEUE,
  MEDIA_QUEUE,
  MONITOR_QUEUE,
  AGENT_QUEUE,
  TIMETABLE_QUEUE,
  LIBRARY_INDEX_QUEUE,
  MAIL_QUEUE,
  LIBRARY_SCOUT_QUEUE,
  SOCIAL_QUEUE,
] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

// Tên job trong từng hàng đợi.
export const JOB_PUBLISH = 'publish'; // đăng một bài khi đến publish_at, data { postId }
export const JOB_PUBLISH_SWEEP = 'sweep'; // quét bù các bài đã quá giờ mà chưa đăng
export const JOB_DEADLINE_SCAN = 'scan';
export const JOB_DAILY_REPORT = 'report';
export const JOB_MEDIA_CLEANUP = 'cleanup'; // F13: xoá bản ghi media chờ quá 1 giờ chưa hoàn tất cùng object mồ côi
export const JOB_AGENT_ACTION_EXPIRE = 'expire'; // A08: chuyển hành động chờ xác nhận quá hạn sang EXPIRED
export const JOB_HEALTH_CHECK = 'health'; // bước 26: mỗi phút
export const JOB_STORAGE_USAGE = 'storage'; // bước 26: mỗi giờ
export const JOB_MONITOR_CLEANUP = 'cleanup'; // bước 26: mỗi ngày
export const JOB_BACKUP = 'backup'; // bước 32: sao lưu CSDL mỗi đêm theo backup.time
export const JOB_GRADUATE_LOCK = 'graduate-lock'; // bước 35: khoá tài khoản học sinh ra trường quá N ngày, mỗi ngày
export const JOB_RETENTION = 'retention'; // bước 37: dọn dữ liệu cũ theo retention.*, mỗi đêm
export const JOB_SOCIAL_CHECK = 'social-check'; // bước 54: kiểm mã truy cập Fanpage mỗi ngày
export const JOB_SOCIAL_PUBLISH = 'social-publish'; // bước 54: một kênh của một bài tới giờ, data { postId, channel }
export const JOB_SOCIAL_SWEEP = 'social-sweep'; // bước 54: mỗi phút đăng bù, gỡ bài kẹt, bỏ qua Zalo chờ quá 72 giờ
export const SCHEDULER_SOCIAL_SWEEP = 'social-sweep';
export const socialJobId = (postId: string, channel: string, at: Date) => `social-${postId}-${channel}-${at.getTime()}`;
export const JOB_SOCIAL_OCCASIONS = 'social-occasions'; // bước 55: soạn nháp + nhắc trước dịp 7 ngày và 1 ngày
export const SCHEDULER_SOCIAL_OCCASIONS = 'social-occasions-daily';
export const SOCIAL_OCCASIONS_CRON = '0 6 * * *'; // 06:00 giờ Việt Nam
// Bước 38 (hàng đợi agent): mỗi người một lịch bản tin, mỗi tác vụ định kỳ một lịch; chẩn đoán cảnh báo là job một lần.
export const JOB_BRIEF = 'brief'; // data { userId }
export const JOB_ROUTINE = 'routine'; // data { routineId }
export const JOB_OPS = 'ops'; // data { alertId }
export const JOB_AGENT_RECONCILE = 'reconcile'; // dựng lại lịch bản tin/tác vụ (người mới thành BGH/ADMIN…)
export const JOB_TASK_DIGEST = 'task-digest'; // bước 39: bản tin việc hằng tuần cho người giao việc
export const JOB_SUGGEST = 'suggest'; // bước 40: một lần gợi ý xếp lịch, data { suggestionId }
export const JOB_LIBRARY_INDEX = 'index'; // bước 41: lập chỉ mục một tài liệu, data { itemId }
export const JOB_MAIL_SEND = 'send'; // bước 43: gửi các email đã tới giờ (theo trần), một lượt
export const JOB_MAIL_ADDRESS = 'address'; // bước 43: email xác minh địa chỉ, data { userId, purpose, token }
// Bước 44 (hàng đợi library-scout): lượt tìm hằng ngày theo library.scout_time, dọn đề xuất quá hạn mỗi ngày, theo dõi link
// và tệp ở nguồn của tài liệu đã đăng mỗi tuần.
export const JOB_LIBRARY_SCOUT = 'scout';
export const JOB_LIBRARY_SCOUT_CLEANUP = 'cleanup';
// Bước 45: lượt tìm theo yêu cầu của thủ thư/BGH (data: { runId }); lượt tự động thử lại dùng JOB_LIBRARY_SCOUT với { retry: true }.
export const JOB_LIBRARY_SCOUT_REQUEST = 'request';
export const JOB_LIBRARY_WATCH = 'watch';
export const SCHEDULER_LIBRARY_SCOUT = 'library-scout-daily';
export const SCHEDULER_LIBRARY_SCOUT_CLEANUP = 'library-scout-cleanup';
export const LIBRARY_SCOUT_CLEANUP_CRON = '10 3 * * *'; // 03:10 giờ Việt Nam
export const SCHEDULER_LIBRARY_WATCH = 'library-watch-weekly';
export const LIBRARY_WATCH_CRON = '0 4 * * 0'; // 04:00 Chủ nhật giờ Việt Nam
export const SCHEDULER_MAIL_SWEEP = 'mail-sweep'; // bước 43: mỗi phút gửi tiếp thư đang chờ (dời vì giờ yên lặng, trần, thử lại)

// Mã bộ lập lịch lặp (job scheduler) trong Redis.
export const SCHEDULER_PUBLISH_SWEEP = 'publish-sweep';
export const SCHEDULER_DEADLINE_SCAN = 'deadline-scan';
export const SCHEDULER_DAILY_REPORT = 'daily-report';
export const SCHEDULER_AGENT_ACTION_EXPIRE = 'agent-action-expire';
export const SCHEDULER_MEDIA_CLEANUP = 'media-cleanup';
export const SCHEDULER_HEALTH_CHECK = 'monitor-health';
export const SCHEDULER_STORAGE_USAGE = 'monitor-storage';
export const SCHEDULER_MONITOR_CLEANUP = 'monitor-cleanup';
export const MONITOR_CLEANUP_CRON = '15 3 * * *'; // 03:15 giờ Việt Nam
export const SCHEDULER_BACKUP = 'backup-nightly';
export const SCHEDULER_GRADUATE_LOCK = 'graduate-lock-daily';
export const GRADUATE_LOCK_CRON = '30 3 * * *'; // 03:30 giờ Việt Nam
export const SCHEDULER_RETENTION = 'retention-nightly';
export const RETENTION_CRON = '45 2 * * *'; // 02:45 giờ Việt Nam (trước sao lưu, ít người dùng)
export const SCHEDULER_SOCIAL_CHECK = 'social-check-daily';
export const SOCIAL_CHECK_CRON = '30 5 * * *'; // 05:30 giờ Việt Nam
export const SCHEDULER_AGENT_RECONCILE = 'agent-reconcile';
export const AGENT_RECONCILE_CRON = '5 0 * * *'; // 00:05 giờ Việt Nam
export const SCHEDULER_TASK_DIGEST = 'task-digest-weekly';
export const TASK_DIGEST_CRON = '0 7 * * 1'; // 07:00 thứ Hai giờ Việt Nam
export const briefSchedulerId = (userId: string) => `brief-${userId}`;
export const routineSchedulerId = (routineId: string) => `routine-${routineId}`;

export const PUBLISH_ATTEMPTS = 3;
export const PUBLISH_BACKOFF_MS = 5_000;
export const SWEEP_EVERY_MS = 60_000;
export const MEDIA_CLEANUP_EVERY_MS = 15 * 60_000;
export const DEADLINE_SCAN_CRON = '*/5 * * * *';
export const TIME_ZONE = 'Asia/Ho_Chi_Minh';

export const publishJobId = (postId: string) => `post-${postId}`;
