import { ForbiddenException } from '@nestjs/common';
import type { ScoreView } from '@pvh/shared';
import { can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { isHomeroomOf } from '../academic/homeroom.js';
import { assignmentCovers, type AssignmentScope } from './score-rules.js';

// Bước 53 – MỌI đường ĐỌC điểm đi qua `scoreAccess` (sổ điểm, bảng nhập điểm, mẫu Excel, danh sách đợt, kết quả học sinh,
// bảng tổng hợp lớp, tổng kết, rèn luyện, phiếu liên lạc). Luật:
//
//   | Ai                                  | Xem                                                                               |
//   | Giáo viên bộ môn (score:enter)      | đúng lớp–môn–học kỳ được phân công (cả nháp); không bao giờ môn khác, lớp khác     |
//   | GVCN (score:enter + chủ nhiệm)      | thêm mọi môn của lớp chủ nhiệm, CHỈ ĐÃ CÔNG BỐ; tổng hợp, tổng kết, phiếu của lớp đó |
//   | BGH (score:read:all)                | toàn trường                                                                        |
//   | Học sinh                            | điểm của mình đã công bố                                                           |
//   | Quản trị                            | không gì cả (không có quyền điểm nào)                                              |
//
// Kiểm rẻ trước: quyền → phân công (`assignmentCovers` theo HỌC KỲ CỦA DỮ LIỆU ĐANG XEM, không phải học kỳ hiện tại: giáo viên
// đã chuyển lớp từ học kỳ II vẫn xem sổ điểm học kỳ I mình dạy) → chủ nhiệm → score:read:all → học sinh chính mình.
// Phần GHI (hạn, khoá sổ, assertEditable…) không ở đây.

export type ScoreTarget =
  | { kind: 'pair'; classId: bigint; subjectId: bigint; semesterId: bigint; schoolYearId: bigint } // một lớp–môn–học kỳ
  | { kind: 'class'; classId: bigint; schoolYearId: bigint } // cả lớp (tổng hợp, tổng kết, rèn luyện, phiếu liên lạc)
  | { kind: 'student'; studentId: bigint; schoolYearId: bigint | null }; // một học sinh trong một năm học

export type ScoreAccessView = ScoreView | 'SELF';

export interface ScoreAccess {
  view: ScoreAccessView;
  publishedOnly: boolean;
}

export interface ScoreAccessOptions {
  // Chỉ nhận các chế độ này (vd. bảng nhập điểm: chủ nhiệm không mở bảng nhập môn khác).
  views?: readonly ScoreAccessView[];
  // Coi `assessment:manage` như người xem toàn trường (bảng nhập điểm: BGH miễn, công bố hộ).
  manageReads?: boolean;
  // Câu 403 (một câu chung cho "không tồn tại" lẫn "không phải lớp mình").
  message?: string;
}

export const SCORE_OUT_OF_SCOPE = 'Bạn không có quyền xem điểm này';

type Db = Pick<PrismaService, 'teachingAssignment' | 'schoolClass' | 'classEnrollment'>;

// Phân công của giáo viên trong một năm học (dạng dùng cho assignmentCovers và bộ lọc danh sách đợt).
export async function scoreScopes(prisma: Pick<PrismaService, 'teachingAssignment'>, actor: Pick<AuthUser, 'id'>, schoolYearId: bigint): Promise<AssignmentScope[]> {
  const rows = await prisma.teachingAssignment.findMany({ where: { teacherId: BigInt(actor.id), schoolYearId } });
  return rows.map((r) => ({
    teacherId: r.teacherId.toString(),
    classId: r.classId.toString(),
    subjectId: r.subjectId.toString(),
    schoolYearId: r.schoolYearId.toString(),
    semesterId: r.semesterId?.toString() ?? null,
  }));
}

// Có trong phân công không (dùng chung cho phần ghi: bảng nhập điểm, Excel, miễn, điều chỉnh).
export async function coversPair(
  prisma: Pick<PrismaService, 'teachingAssignment'>,
  actor: AuthUser,
  pair: { classId: bigint; subjectId: bigint; semesterId: bigint; schoolYearId: bigint },
): Promise<boolean> {
  if (!can(actor, 'score:enter')) return false;
  return assignmentCovers(await scoreScopes(prisma, actor, pair.schoolYearId), {
    teacherId: actor.id,
    classId: pair.classId.toString(),
    subjectId: pair.subjectId.toString(),
    schoolYearId: pair.schoolYearId.toString(),
    semesterId: pair.semesterId.toString(),
  });
}

// Quyết định ai xem được gì (hàm thuần sau khi đã có các sự kiện), để unit test luật mà không cần CSDL.
export function decideScoreAccess(
  facts: { canEnter: boolean; canReadAll: boolean; canManage: boolean; covers: boolean; homeroom: boolean; self: boolean; kind: ScoreTarget['kind'] },
  opts: Pick<ScoreAccessOptions, 'views' | 'manageReads'> = {},
): ScoreAccess | null {
  const candidates: ScoreAccess[] = [];
  if (facts.kind === 'pair' && facts.canEnter && facts.covers) candidates.push({ view: 'TEACHER', publishedOnly: false });
  if (facts.canEnter && facts.homeroom) candidates.push({ view: 'HOMEROOM', publishedOnly: true });
  if (facts.canReadAll || (opts.manageReads && facts.canManage)) candidates.push({ view: 'PRINCIPAL', publishedOnly: false });
  if (facts.kind === 'student' && facts.self) candidates.push({ view: 'SELF', publishedOnly: true });
  // TEACHER (cả nháp) và PRINCIPAL được ưu tiên hơn HOMEROOM (chỉ đã công bố) khi một người có nhiều chế độ.
  const order: ScoreAccessView[] = ['TEACHER', 'PRINCIPAL', 'HOMEROOM', 'SELF'];
  const allowed = candidates.filter((c) => !opts.views || opts.views.includes(c.view)).sort((a, b) => order.indexOf(a.view) - order.indexOf(b.view));
  return allowed[0] ?? null;
}

export async function scoreAccess(prisma: Db, actor: AuthUser, target: ScoreTarget, opts: ScoreAccessOptions = {}): Promise<ScoreAccess> {
  const canEnter = can(actor, 'score:enter');
  const canReadAll = can(actor, 'score:read:all');
  const canManage = can(actor, 'assessment:manage');
  const self = target.kind === 'student' && actor.roles.includes('STUDENT') && actor.id === target.studentId.toString();
  const deny = () => new ForbiddenException(opts.message ?? SCORE_OUT_OF_SCOPE);
  if (!canEnter && !canReadAll && !(opts.manageReads && canManage) && !self) throw deny();

  const covers = target.kind === 'pair' && canEnter ? await coversPair(prisma, actor, target) : false;
  let homeroom = false;
  if (canEnter && !covers) {
    if (target.kind === 'student') {
      const enrollment = target.schoolYearId
        ? await prisma.classEnrollment.findUnique({ where: { studentId_schoolYearId: { studentId: target.studentId, schoolYearId: target.schoolYearId } } })
        : null;
      homeroom = !!enrollment && (await isHomeroomOf(prisma, actor, enrollment.classId));
    } else {
      homeroom = await isHomeroomOf(prisma, actor, target.classId);
    }
  }
  const access = decideScoreAccess({ canEnter, canReadAll, canManage, covers, homeroom, self, kind: target.kind }, opts);
  if (!access) throw deny();
  return access;
}
