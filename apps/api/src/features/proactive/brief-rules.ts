import {
  BRIEF_DEFAULT_TIME,
  type BriefProfile,
  type DeliveryChannel,
  type Role,
} from '@pvh/shared';
import { clockText } from '../../common/utils/clock.js';

// Hàm thuần của bản tin sáng (bước 38), có unit test ở brief-rules.spec.ts.
// Dữ liệu có cấu trúc (BriefFacts) do BriefService thu thập theo đúng quyền của người nhận; ở đây chỉ ghép thành các nhóm mục.

const TZ = 'Asia/Ho_Chi_Minh';
const LIST_LIMIT = 5;

export const vnTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
export const vnDateTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hour12: false });
export const vnDayText = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

// Một người nhiều vai trò: dùng mẫu của vai trò "cao" nhất. Vai trò khác (biên tập, thủ thư, học sinh) chưa có bản tin.
export function briefProfile(roles: readonly Role[]): BriefProfile | null {
  if (roles.includes('PRINCIPAL')) return 'principal';
  if (roles.includes('ADMIN')) return 'admin';
  if (roles.includes('TEACHER')) return 'teacher';
  return null;
}

export const briefDefaultEnabled = (profile: BriefProfile) => profile !== 'teacher';

export interface BriefPrefRow {
  enabled: boolean | null;
  sendTime: Date;
  channel: string;
  lastSentOn: Date | null;
}

// Cài đặt có hiệu lực: chưa có dòng hoặc `enabled` rỗng thì theo mặc định của vai trò.
export function resolveBriefPref(profile: BriefProfile | null, row: BriefPrefRow | null) {
  if (!profile) return { enabled: false, isDefault: true, time: BRIEF_DEFAULT_TIME, channel: 'auto' as DeliveryChannel };
  const isDefault = row?.enabled === null || row?.enabled === undefined;
  return {
    enabled: isDefault ? briefDefaultEnabled(profile) : row!.enabled!,
    isDefault,
    time: (row && clockText(row.sendTime)) ?? BRIEF_DEFAULT_TIME,
    channel: (row?.channel ?? 'auto') as DeliveryChannel,
  };
}

// "01/01/2027, 29/04/2027" → các ngày YYYY-MM-DD (bỏ qua mục sai dạng; cấu hình đã được kiểm tra khi lưu).
export function parseHolidays(text: string): Set<string> {
  const days = new Set<string>();
  for (const part of text.split(',')) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(part.trim());
    if (m) days.add(`${m[3]}-${m[2]}-${m[1]}`);
  }
  return days;
}

export type BriefSkipReason = 'sunday' | 'holiday' | 'already_sent';

// Chống gửi trùng và ngày nghỉ: Chủ nhật, ngày nghỉ ở cấu hình, đã gửi trong ngày (theo giờ Việt Nam).
export function briefSkipReason(input: { day: string; weekday: number; holidays: Set<string>; lastSentOn: string | null }): BriefSkipReason | null {
  if (input.weekday === 7) return 'sunday';
  if (input.holidays.has(input.day)) return 'holiday';
  if (input.lastSentOn && input.lastSentOn >= input.day) return 'already_sent';
  return null;
}

export interface PrincipalFacts {
  // null = người nhận không có quyền xem mục đó (mục bị bỏ hẳn).
  pendingReview: number | null;
  scheduledToday: { title: string; at: string }[] | null;
  overdueTasks: number | null;
  openAlerts: number | null;
  pendingAdjustments: number | null;
  // Bước 55: dịp sắp tới 7 ngày (tên + ngày); null = không có quyền mạng xã hội. Không tuỳ chọn để mọi chỗ tạo phải điền.
  upcomingOccasions: { name: string; date: string }[] | null;
}

export interface TeacherFacts {
  periods: { period: number; className: string; subjectName: string | null; roomName: string | null; fixedName: string | null }[];
  tasksOverdue: { title: string; dueAt: string }[];
  tasksDueSoon: { title: string; dueAt: string }[];
  unreadAnnouncements: number;
  // Chỉ tên đợt và hạn nhập (không số ô trống, không giá trị). null = không có quyền nhập điểm.
  scoreDeadlines: { name: string; deadline: string }[] | null;
}

export interface AdminFacts {
  services: { name: string; status: 'UP' | 'DOWN' | 'UNKNOWN' }[];
  backup: { enabled: boolean; lastStatus: 'RUNNING' | 'SUCCESS' | 'FAILED' | null; lastAt: string | null; lastSuccessAt: string | null; stale: boolean };
  errors24h: number;
  blockedEntries: number;
  failedLogins24h: number;
}

export interface BriefFacts {
  profile: BriefProfile;
  day: string; // YYYY-MM-DD giờ Việt Nam
  events: { title: string; startAt: string; location: string | null }[];
  principal?: PrincipalFacts;
  teacher?: TeacherFacts;
  admin?: AdminFacts;
}

export interface BriefSection {
  key: string;
  title: string;
  items: string[];
  // Số mục (ghi vào audit `agent.brief`, không ghi nội dung).
  count: number;
  // Mục liên quan điểm: KHÔNG đưa cho Claude; trên Telegram chỉ ghi số lượng + "xem trên web".
  scoreRelated?: boolean;
}

export interface Brief {
  title: string;
  sections: BriefSection[];
  text: string;
}

const listed = <T>(rows: T[], line: (row: T) => string): string[] => {
  const items = rows.slice(0, LIST_LIMIT).map(line);
  if (rows.length > LIST_LIMIT) items.push(`… và ${rows.length - LIST_LIMIT} mục khác`);
  return items;
};

function principalSections(p: PrincipalFacts, delivery: 'telegram' | 'web'): BriefSection[] {
  const sections: BriefSection[] = [];
  if (p.pendingReview !== null || p.scheduledToday !== null) {
    const items: string[] = [];
    if (p.pendingReview !== null) items.push(p.pendingReview > 0 ? `${p.pendingReview} bài đang chờ duyệt` : 'Không có bài chờ duyệt');
    if (p.scheduledToday !== null && p.scheduledToday.length > 0) {
      items.push(`${p.scheduledToday.length} bài hẹn đăng hôm nay:`, ...listed(p.scheduledToday, (s) => `  ${vnTime(s.at)} – ${s.title}`));
    }
    sections.push({ key: 'posts', title: 'Bài viết', items, count: (p.pendingReview ?? 0) + (p.scheduledToday?.length ?? 0) });
  }
  if (p.overdueTasks !== null) {
    sections.push({
      key: 'tasks',
      title: 'Công việc',
      items: [p.overdueTasks > 0 ? `${p.overdueTasks} việc quá hạn chưa xong trong trường` : 'Không có việc quá hạn'],
      count: p.overdueTasks,
    });
  }
  if (p.openAlerts !== null) {
    sections.push({
      key: 'alerts',
      title: 'Hệ thống',
      items: [p.openAlerts > 0 ? `${p.openAlerts} cảnh báo hệ thống đang mở` : 'Không có cảnh báo hệ thống'],
      count: p.openAlerts,
    });
  }
  if (p.upcomingOccasions && p.upcomingOccasions.length > 0) {
    sections.push({
      key: 'occasions',
      title: 'Dịp sắp tới (7 ngày)',
      items: listed(p.upcomingOccasions, (o) => `${vnDayText(o.date)} – ${o.name}`),
      count: p.upcomingOccasions.length,
    });
  }
  if (p.pendingAdjustments !== null && p.pendingAdjustments > 0) {
    sections.push({
      key: 'adjustments',
      title: 'Điều chỉnh điểm',
      items: [
        delivery === 'telegram'
          ? `Có ${p.pendingAdjustments} đề nghị điều chỉnh điểm đang chờ duyệt – xem trên web`
          : `${p.pendingAdjustments} đề nghị điều chỉnh điểm đang chờ duyệt`,
      ],
      count: p.pendingAdjustments,
      scoreRelated: true,
    });
  }
  return sections;
}

function teacherSections(t: TeacherFacts, delivery: 'telegram' | 'web'): BriefSection[] {
  const sections: BriefSection[] = [];
  const periods = [...t.periods].sort((a, b) => a.period - b.period);
  sections.push({
    key: 'timetable',
    title: 'Tiết dạy hôm nay',
    items: periods.length
      ? periods.map((p) => `Tiết ${p.period}: ${p.fixedName ?? p.subjectName ?? 'Tiết học'} – ${p.className}${p.roomName ? ` (${p.roomName})` : ''}`)
      : ['Hôm nay không có tiết dạy'],
    count: periods.length,
  });
  const taskItems = [
    ...listed(t.tasksOverdue, (x) => `Quá hạn: ${x.title} (hạn ${vnDateTime(x.dueAt)})`),
    ...listed(t.tasksDueSoon, (x) => `Sắp đến hạn: ${x.title} (hạn ${vnDateTime(x.dueAt)})`),
  ];
  sections.push({
    key: 'tasks',
    title: 'Việc được giao',
    items: taskItems.length ? taskItems : ['Không có việc sắp đến hạn'],
    count: t.tasksOverdue.length + t.tasksDueSoon.length,
  });
  sections.push({
    key: 'announcements',
    title: 'Thông báo',
    items: [t.unreadAnnouncements > 0 ? `${t.unreadAnnouncements} thông báo chưa đọc` : 'Đã đọc hết thông báo'],
    count: t.unreadAnnouncements,
  });
  if (t.scoreDeadlines && t.scoreDeadlines.length > 0) {
    sections.push({
      key: 'scoreDeadlines',
      title: 'Hạn nhập điểm',
      items:
        delivery === 'telegram'
          ? [`Có ${t.scoreDeadlines.length} đợt sắp hết hạn nhập điểm – xem trên web`]
          : listed(t.scoreDeadlines, (d) => `${d.name}: hạn ${vnDateTime(d.deadline)}`),
      count: t.scoreDeadlines.length,
      scoreRelated: true,
    });
  }
  return sections;
}

function adminSections(a: AdminFacts): BriefSection[] {
  const down = a.services.filter((s) => s.status === 'DOWN');
  const unknown = a.services.filter((s) => s.status === 'UNKNOWN');
  const services = down.length
    ? down.map((s) => `${s.name} đang ngừng`)
    : [unknown.length === a.services.length ? 'Chưa có kết quả kiểm tra dịch vụ' : 'Mọi dịch vụ hoạt động bình thường'];
  const b = a.backup;
  const backup = !b.enabled
    ? ['Sao lưu tự động đang tắt']
    : b.lastStatus === 'FAILED'
      ? [`Lần sao lưu gần nhất bị lỗi${b.lastAt ? ` (${vnDateTime(b.lastAt)})` : ''}`]
      : b.stale
        ? ['Quá 26 giờ chưa có bản sao lưu thành công']
        : [`Sao lưu gần nhất thành công lúc ${b.lastSuccessAt ? vnDateTime(b.lastSuccessAt) : '--'}`];
  return [
    { key: 'services', title: 'Dịch vụ', items: services, count: down.length },
    { key: 'backup', title: 'Sao lưu', items: backup, count: b.lastStatus === 'FAILED' || b.stale ? 1 : 0 },
    { key: 'errors', title: 'Lỗi 24 giờ qua', items: [a.errors24h > 0 ? `${a.errors24h} lỗi máy chủ` : 'Không có lỗi máy chủ'], count: a.errors24h },
    {
      key: 'security',
      title: 'Đăng nhập',
      items: [
        a.blockedEntries > 0 ? `${a.blockedEntries} tài khoản/IP đang bị chặn tạm vì nhập sai nhiều lần` : 'Không có tài khoản bị chặn do nhập sai',
        ...(a.failedLogins24h > 0 ? [`${a.failedLogins24h} lần đăng nhập sai trong 24 giờ`] : []),
      ],
      count: a.blockedEntries,
    },
  ];
}

// Ghép bản tin theo vai trò. `delivery` quyết định cách ghi mục liên quan điểm (Telegram chỉ ghi số lượng).
export function buildBrief(facts: BriefFacts, delivery: 'telegram' | 'web'): Brief {
  const title = `Bản tin sáng ${vnDayText(facts.day)}`;
  const sections: BriefSection[] = [];
  if (facts.profile === 'principal' && facts.principal) sections.push(...principalSections(facts.principal, delivery));
  if (facts.profile === 'teacher' && facts.teacher) sections.push(...teacherSections(facts.teacher, delivery));
  if (facts.profile === 'admin' && facts.admin) sections.push(...adminSections(facts.admin));
  if (facts.events.length > 0) {
    sections.push({
      key: 'events',
      title: 'Sự kiện hôm nay',
      items: listed(facts.events, (e) => `${vnTime(e.startAt)} – ${e.title}${e.location ? ` (${e.location})` : ''}`),
      count: facts.events.length,
    });
  }
  return { title, sections, text: renderSections(title, sections) };
}

export function renderSections(title: string, sections: BriefSection[]): string {
  return [`📋 ${title}`, renderBlocks(sections)].filter(Boolean).join('\n\n');
}

// Các nhóm mục dạng gạch đầu dòng (không có dòng tiêu đề bản tin).
export function renderBlocks(sections: BriefSection[]): string {
  return sections.map((s) => `${s.title}:\n${s.items.map((i) => (i.startsWith('  ') ? i : `• ${i}`)).join('\n')}`).join('\n\n');
}

// Phần đưa cho Claude viết lại: chỉ các mục không liên quan điểm.
export const claudeSections = (brief: Brief) => brief.sections.filter((s) => !s.scoreRelated);
export const scoreSections = (brief: Brief) => brief.sections.filter((s) => s.scoreRelated);

// Bước 43: bản email của bản tin sáng = chỉ số lượng từng nhóm (không phải đoạn Claude viết, không tên đợt/hạn điểm), kèm
// liên kết cổng do mẫu email thêm. Dùng bản `telegram` của buildBrief (mục điểm chỉ ghi số lượng).
export function briefEmailSummary(brief: Brief): string {
  const parts = brief.sections.filter((s) => s.count > 0).map((s) => `${s.title}: ${s.count}`);
  return parts.length ? parts.join(' · ') : 'Hôm nay chưa có việc cần chú ý. Xem chi tiết trên cổng.';
}

// Số mục từng nhóm cho audit (không có nội dung).
export const briefCounts = (brief: Brief) => Object.fromEntries(brief.sections.map((s) => [s.key, s.count]));
