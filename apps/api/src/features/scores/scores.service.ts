import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  regularGap,
  regularGapLine,
  type AssessmentCancelPreviewDto,
  type AssessmentClassDto,
  type AssessmentDto,
  type ScoreContextDto,
  type RosterMarkDto,
  type RegularGapRowDto,
  type ScoreProgressDto,
  type ScoreRowDto,
  type ScoreSheetDto,
  type ScoreStatus,
  type ScoreVerdict,
} from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { activeEnrollmentWhere, enrolledThroughYear, enrolledThroughYearWhere } from '../academic/enrollment.js';
import { resolveViewYear } from '../academic/viewable-years.js';
import { adjustmentReopenUntil, assertYearOpen, closedYearMessage, closedYearName } from '../academic/school-year-guard.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ScoreChangeNotifier } from './score-change-notifier.service.js';
import { vnToday } from '../timetable/timetable-dates.js';
import type {
  AssessmentsQuery,
  CancelAssessmentInput,
  CreateAssessmentInput,
  ExemptionInput,
  ProgressQuery,
  SaveScoresInput,
  UpdateAssessmentInput,
} from './dto/scores.dto.js';
import {
  assignmentCovers,
  buildAssessmentCode,
  codeStem,
  desiredFromInput,
  diffScore,
  type AssignmentScope,
  type CodeInput,
  type DesiredScore,
} from './score-rules.js';
import { scoreAccess, scoreScopes } from './score-access.js';
import { pairKey as periodKey, periodsPerWeekMap, regularCounts } from './score-periods.js';
import { effectiveDeadline, isLocked, ScoreCalendarService } from './score-calendar.service.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, CLASS_ORDER, className, type ClassNameParts } from '../academic/class-name.js';

// Số lần ghi điểm (lưu lưới, nhập Excel, công bố, miễn) tối đa mỗi phút cho một tài khoản.
export const SCORE_WRITES_PER_MIN = 60;
export const OUT_OF_SCOPE = 'Bạn không phụ trách lớp–môn của đợt thi này';

const ASSESSMENT_INCLUDE = {
  semester: { include: { schoolYear: true } },
  subject: true,
  creator: { select: { fullName: true } },
  canceller: { select: { fullName: true } },
} satisfies Prisma.AssessmentInclude;

// Bước 36: huỷ / khôi phục đợt thi làm đổi dữ liệu tính tổng kết. Module tổng kết (term-results) đăng ký hai hàm này
// (giống ScoreAdjustmentsService.onApproved) để tính lại bản chụp đã chốt và xem trước tác động, tránh phụ thuộc vòng.
export interface CancelChange {
  assessmentId: bigint;
  semesterId: bigint;
  studentIds: bigint[];
  actorId: string;
  reason: string | null;
}
export type CancelListener = (change: CancelChange) => Promise<{ publishedStudentIds: bigint[] }>;
export type CancelPreviewer = (change: Omit<CancelChange, 'actorId' | 'reason'>) => Promise<Omit<AssessmentCancelPreviewDto, 'published' | 'studentsWithScores'>>;
type AssessmentRow = Prisma.AssessmentGetPayload<{ include: typeof ASSESSMENT_INCLUDE }>;

const AC_INCLUDE = { class: { include: { grade: true } }, assessment: { include: ASSESSMENT_INCLUDE } } satisfies Prisma.AssessmentClassInclude;
type AssessmentClassRow = Prisma.AssessmentClassGetPayload<{ include: typeof AC_INCLUDE }>;

export interface SheetAccess {
  ac: AssessmentClassRow;
  inScope: boolean; // giáo viên được phân công lớp–môn ở học kỳ của đợt
  manager: boolean; // BGH (assessment:manage)
  deadlinePassed: boolean; // quá hạn có hiệu lực hoặc học kỳ đã khoá sổ (bước 19)
  effectiveDeadline: Date | null;
  semesterLocked: boolean;
  // Bước 35: tên năm học nếu năm của đợt đã kết thúc (chỉ đọc), và hạn BGH mở lại điều chỉnh điểm cho lớp này.
  yearClosed: string | null;
  adjustOpenUntil: Date | null;
}

// Một dòng của bảng đợt thi–lớp (bước 33): học sinh đang học trong lớp, hoặc đã rời lớp (nghỉ học/chuyển lớp) nhưng
// còn điểm nhập ở lớp này. Điểm nhập ở lớp khác (đợt chung của khối, trước khi chuyển lớp) chỉ xem, không sửa ở đây.
export interface SheetStudent {
  id: bigint;
  code: string;
  fullName: string;
  current: boolean; // đang học trong lớp: tính vào sĩ số và tiến độ
  mark: RosterMarkDto | null;
  score: Prisma.ScoreGetPayload<{ include: { class: { select: typeof CLASS_NAME_SELECT } } }> | null;
  enteredInClassName: string | null;
  editable: boolean;
}

const STUDENT_SELECT = { id: true, fullName: true, studentProfile: { select: { studentCode: true } } } satisfies Prisma.UserSelect;

export type NormalizedEntry = { studentId: bigint; desired: DesiredScore };
export type WriteSource = 'GRID' | 'EXCEL' | 'EXEMPT' | 'ADJUST';
export interface ApplyResult {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (s: string) => new Date(`${s}T00:00:00.000Z`);
const num = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));

// Sắp xếp kiểu sổ điểm: theo tên (từ cuối) rồi họ đệm.
export function byVietnameseName(a: string, b: string): number {
  const last = (s: string) => s.trim().split(/\s+/).at(-1) ?? s;
  return last(a).localeCompare(last(b), 'vi') || a.localeCompare(b, 'vi');
}

// Đợt thi và nhập điểm (bước 18). Điểm là dữ liệu nhạy cảm: chỉ giáo viên được phân công (score:enter, đúng lớp–môn–học kỳ)
// được nhập; BGH (assessment:manage, score:read:all) tạo đợt chung, xem, đặt miễn; ADMIN không có quyền nào.
// Giá trị điểm chỉ nằm ở scores và score_history, audit_logs chỉ ghi số lượng.
@Injectable()
export class ScoresService {
  private readonly logger = new Logger(ScoresService.name);
  private readonly cancelListeners: CancelListener[] = [];
  private cancelPreviewer: CancelPreviewer | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly limits: RateLimitService,
    private readonly calendar: ScoreCalendarService,
    private readonly notifications: NotificationsService,
    private readonly changes: ScoreChangeNotifier,
  ) {}

  // ───────────── Ngữ cảnh, danh sách, tiến độ ─────────────

  // Năm đang xem: năm hiện hành hoặc năm được chọn ở bộ chọn năm học (bước 35, năm cũ chỉ xem).
  async context(actor: AuthUser, schoolYearId?: string): Promise<ScoreContextDto> {
    this.assertAnyScorePermission(actor);
    const view = await resolveViewYear(this.prisma, actor, schoolYearId);
    const year = view.year
      ? await this.prisma.schoolYear.findUnique({ where: { id: BigInt(view.year.id) }, include: { semesters: { orderBy: { number: 'asc' } } } })
      : null;
    const canManage = can(actor, 'assessment:manage');
    const canReadAll = can(actor, 'score:read:all');
    if (!year) {
      return {
        schoolYearId: null,
        schoolYearName: null,
        semesters: [],
        currentSemesterId: null,
        pairs: [],
        subjects: [],
        canManage,
        canReadAll,
        homeroomClasses: [],
        years: view.years,
        yearClosed: false,
      };
    }
    // Lớp chủ nhiệm (giáo viên): xem bảng điểm tổng hợp của lớp (bước 19).
    const homeroom = can(actor, 'score:enter')
      ? await this.prisma.schoolClass.findMany({ where: { schoolYearId: year.id, homeroomTeacherId: BigInt(actor.id) }, include: { grade: true }, orderBy: CLASS_ORDER })
      : [];

    const pairs = can(actor, 'score:enter')
      ? await this.prisma.teachingAssignment.findMany({
          where: { teacherId: BigInt(actor.id), class: { schoolYearId: year.id } },
          include: { class: { include: { grade: true } }, subject: true },
        })
      : [];
    const subjects = canManage
      ? await this.prisma.subject.findMany({ orderBy: { name: 'asc' } })
      : [];
    return {
      schoolYearId: year.id.toString(),
      schoolYearName: year.name,
      semesters: year.semesters.map((s) => ({
        id: s.id.toString(),
        number: s.number,
        name: semesterName(s),
        startDate: day(s.startDate),
        endDate: day(s.endDate),
      })),
      currentSemesterId: this.currentSemester(year.semesters)?.id.toString() ?? null,
      pairs: pairs
        .map((p) => ({
          classId: p.classId.toString(),
          className: className(p.class),
          gradeLevel: p.class.grade.level,
          subjectId: p.subjectId.toString(),
          subjectCode: p.subject.code,
          subjectName: p.subject.name,
          gradingType: p.subject.gradingType,
          semesterId: p.semesterId?.toString() ?? null,
        }))
        .sort((a, b) => a.className.localeCompare(b.className, 'vi') || a.subjectName.localeCompare(b.subjectName, 'vi')),
      subjects: subjects.map((s) => ({ id: s.id.toString(), code: s.code, name: s.name, gradingType: s.gradingType })),
      canManage,
      canReadAll,
      homeroomClasses: homeroom.map((c) => ({ id: c.id.toString(), name: className(c) })),
      years: view.years,
      yearClosed: !!view.year?.closed,
    };
  }

  // Giáo viên: chỉ các đợt (và các lớp của đợt) thuộc lớp–môn mình được phân công. BGH: mọi đợt.
  async list(actor: AuthUser, query: AssessmentsQuery): Promise<AssessmentDto[]> {
    this.assertAnyScorePermission(actor);
    const semester = await this.semesterOrDefault(query.semesterId);
    if (!semester) return [];
    const where: Prisma.AssessmentWhereInput = {
      semesterId: semester.id,
      type: query.type,
      subjectId: query.subjectId ? parseId(query.subjectId) : undefined,
      classes: query.classId ? { some: { classId: parseId(query.classId) } } : undefined,
    };

    const readAll = can(actor, 'score:read:all') || can(actor, 'assessment:manage');
    let scopes: AssignmentScope[] = [];
    if (!readAll) {
      scopes = (await this.teacherScopes(actor, semester.schoolYearId)).filter(
        (s) => s.semesterId === null || s.semesterId === semester.id.toString(),
      );
      if (scopes.length === 0) return [];
      where.AND = [{ OR: scopes.map((s) => ({ subjectId: BigInt(s.subjectId), classes: { some: { classId: BigInt(s.classId) } } })) }];
    }

    const rows = await this.prisma.assessment.findMany({
      where,
      include: { ...ASSESSMENT_INCLUDE, classes: { include: { class: { include: { grade: true } } } } },
      orderBy: [{ testDate: 'desc' }, { id: 'desc' }],
    });
    const visible = rows.map((a) => ({
      ...a,
      classes: readAll
        ? a.classes
        : a.classes.filter((c) =>
            assignmentCovers(scopes, {
              teacherId: actor.id,
              classId: c.classId.toString(),
              subjectId: a.subjectId.toString(),
              schoolYearId: a.semester.schoolYearId.toString(),
              semesterId: a.semesterId.toString(),
            }),
          ),
    }));
    const counts = await this.classCounts(visible.flatMap((a) => a.classes.map((c) => ({ assessmentId: a.id, classId: c.classId }))));
    return visible.map((a) => this.toDto(a, a.classes.map((c) => this.classDto(c, counts))));
  }

  async progress(actor: AuthUser, query: ProgressQuery): Promise<ScoreProgressDto> {
    assertPermission(actor, 'score:read:all');
    const semester = await this.semesterOrDefault(query.semesterId);
    if (!semester) return { assessments: [], totals: { assessments: 0, classes: 0, complete: 0, published: 0 }, regularGaps: [] };
    const rows = await this.prisma.assessment.findMany({
      where: {
        semesterId: semester.id,
        status: 'ACTIVE', // bước 36: đợt đã huỷ không tính vào tiến độ
        type: query.type,
        subjectId: query.subjectId ? parseId(query.subjectId) : undefined,
      },
      include: { ...ASSESSMENT_INCLUDE, classes: { include: { class: { include: { grade: true } } } } },
      orderBy: [{ testDate: 'desc' }, { id: 'desc' }],
    });
    const filtered = rows
      .map((a) => ({
        ...a,
        classes: a.classes
          .filter((c) => query.gradeLevel === undefined || c.class.grade.level === query.gradeLevel)
          .sort((x, y) => className(x.class).localeCompare(className(y.class), 'vi')),
      }))
      .filter((a) => a.classes.length > 0);

    const counts = await this.classCounts(filtered.flatMap((a) => a.classes.map((c) => ({ assessmentId: a.id, classId: c.classId }))));
    // Giáo viên dạy lớp–môn (phân công theo học kỳ ưu tiên hơn phân công cả năm).
    const assignments = await this.prisma.teachingAssignment.findMany({
      where: {
        class: { schoolYearId: semester.schoolYearId },
        OR: [{ semesterId: null }, { semesterId: semester.id }],
        classId: { in: [...new Set(filtered.flatMap((a) => a.classes.map((c) => c.classId)))] },
      },
      include: { teacher: { select: { fullName: true } } },
      orderBy: { semesterId: { sort: 'asc', nulls: 'first' } },
    });
    const teacherOf = new Map(assignments.map((t) => [`${t.classId}:${t.subjectId}`, t.teacher.fullName]));

    let classes = 0;
    let complete = 0;
    let published = 0;
    const assessments = filtered.map((a) => {
      const { classes: _omit, ...dto } = this.toDto(a, []);
      return {
        ...dto,
        classes: a.classes.map((c) => {
          const base = this.classDto(c, counts);
          classes++;
          if (base.students > 0 && base.entered >= base.students) complete++;
          if (base.status === 'PUBLISHED') published++;
          return { ...base, teacherName: teacherOf.get(`${c.classId}:${a.subjectId}`) ?? null };
        }),
      };
    });
    return { assessments, totals: { assessments: assessments.length, classes, complete, published }, regularGaps: await this.regularGaps(semester, query) };
  }

  // Bước 53: lớp–môn được phân công ở học kỳ còn thiếu cột thường xuyên theo TT22 (chỉ cảnh báo; chỉ số cột, không điểm).
  private async regularGaps(
    semester: { id: bigint; schoolYearId: bigint },
    query: Pick<ProgressQuery, 'gradeLevel' | 'subjectId'>,
  ): Promise<RegularGapRowDto[]> {
    const assignments = await this.prisma.teachingAssignment.findMany({
      where: {
        class: { schoolYearId: semester.schoolYearId, grade: query.gradeLevel === undefined ? undefined : { level: query.gradeLevel } },
        OR: [{ semesterId: null }, { semesterId: semester.id }],
        subjectId: query.subjectId ? parseId(query.subjectId) : undefined,
      },
      include: { class: { select: { ...CLASS_NAME_SELECT } }, subject: { select: { name: true, gradingType: true } } },
    });
    const classIds = [...new Set(assignments.map((a) => a.classId))];
    const [periods, counts, rules] = await Promise.all([
      periodsPerWeekMap(this.prisma, classIds),
      regularCounts(this.prisma, semester.id, classIds),
      this.calendar.ranking(),
    ]);
    const formula = await this.calendar.formula();
    const seen = new Set<string>();
    const out: RegularGapRowDto[] = [];
    for (const a of assignments) {
      const key = periodKey(a.classId, a.subjectId);
      if (seen.has(key)) continue;
      seen.add(key);
      const comment = a.subject.gradingType === 'COMMENT' ? { ruleCount: rules.comment.regularCount } : null;
      const gap = regularGap(formula, periods.get(key) ?? null, counts.get(key) ?? 0, comment);
      if (gap.missing === 0) continue;
      out.push({
        classId: a.classId.toString(),
        className: className(a.class),
        subjectId: a.subjectId.toString(),
        subjectName: a.subject.name,
        present: gap.present,
        required: gap.required,
        missing: gap.missing,
        text: regularGapLine(a.subject.name, gap, comment)!,
      });
    }
    return out.sort((x, y) => x.className.localeCompare(y.className, 'vi') || x.subjectName.localeCompare(y.subjectName, 'vi'));
  }

  // ───────────── Tạo / sửa / xoá đợt thi ─────────────

  async create(actor: AuthUser, input: CreateAssessmentInput, ip?: string): Promise<AssessmentDto> {
    if (input.type === 'THUONG_XUYEN') assertPermission(actor, 'score:enter');
    else assertPermission(actor, 'assessment:manage');

    const semester = await this.prisma.semester.findUnique({ where: { id: parseId(input.semesterId) }, include: { schoolYear: true } });
    if (!semester) throw new BadRequestException('Học kỳ không tồn tại');
    await assertYearOpen(this.prisma, semester.schoolYearId);
    const subject = await this.prisma.subject.findUnique({ where: { id: parseId(input.subjectId) } });
    if (!subject) throw new BadRequestException('Môn học không tồn tại');

    let classIds: bigint[];
    let codeInput: CodeInput;
    let gradeLevel: number | null = null;
    if (input.type === 'THUONG_XUYEN') {
      const cls = await this.prisma.schoolClass.findUnique({ where: { id: parseId(input.classId) }, include: { grade: true } });
      const scopes = await this.teacherScopes(actor, semester.schoolYearId);
      const covered =
        !!cls &&
        assignmentCovers(scopes, {
          teacherId: actor.id,
          classId: cls.id.toString(),
          subjectId: subject.id.toString(),
          schoolYearId: semester.schoolYearId.toString(),
          semesterId: semester.id.toString(),
        });
      if (!cls || !covered) throw new ForbiddenException('Bạn chỉ tạo được đợt kiểm tra cho lớp–môn mình được phân công ở học kỳ này');
      classIds = [cls.id];
      codeInput = { type: input.type, schoolYearName: semester.schoolYear.name, semesterNumber: semester.number, subjectCode: subject.code, scope: { className: className(cls) } };
    } else {
      gradeLevel = input.gradeLevel;
      const gradeClasses = await this.prisma.schoolClass.findMany({
        where: { schoolYearId: semester.schoolYearId, grade: { level: gradeLevel } },
        orderBy: CLASS_ORDER,
      });
      if (input.classIds) {
        const allowed = new Set(gradeClasses.map((c) => c.id.toString()));
        const bad = input.classIds.filter((c) => !allowed.has(c));
        if (bad.length > 0) throw new BadRequestException(`Có lớp không thuộc khối ${gradeLevel} của năm học ${semester.schoolYear.name}`);
        classIds = [...new Set(input.classIds)].map((c) => BigInt(c));
      } else {
        classIds = gradeClasses.map((c) => c.id);
      }
      if (classIds.length === 0) throw new BadRequestException(`Khối ${gradeLevel} chưa có lớp nào trong năm học ${semester.schoolYear.name}`);
      codeInput = { type: input.type, schoolYearName: semester.schoolYear.name, semesterNumber: semester.number, subjectCode: subject.code, scope: { gradeLevel } };
    }
    if (input.testDate < day(semester.startDate) || input.testDate > day(semester.endDate)) {
      throw new BadRequestException(`Ngày kiểm tra phải nằm trong ${semesterName(semester)} (${day(semester.startDate)} – ${day(semester.endDate)})`);
    }

    const customCode = input.type === 'THUONG_XUYEN' ? undefined : input.code;
    const deadline = input.type === 'THUONG_XUYEN' ? null : (input.entryDeadline ?? null);
    let created: AssessmentRow | undefined;
    for (let attempt = 0; !created; attempt++) {
      const stem = codeStem(codeInput);
      const existing = customCode ? [] : (await this.prisma.assessment.findMany({ where: { code: { startsWith: stem } }, select: { code: true } })).map((c) => c.code);
      const code = customCode ?? buildAssessmentCode(codeInput, existing);
      try {
        created = await this.prisma.assessment.create({
          data: {
            code,
            type: input.type,
            semesterId: semester.id,
            subjectId: subject.id,
            gradeLevel,
            testDate: dateOf(input.testDate),
            description: input.description || null,
            entryDeadline: deadline ? new Date(deadline) : null,
            createdBy: BigInt(actor.id),
            classes: { create: classIds.map((classId) => ({ classId })) },
          },
          include: ASSESSMENT_INCLUDE,
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // Mã tự sinh có thể trùng khi hai người tạo cùng lúc: sinh lại. Mã do BGH đặt thì báo trùng.
        if (customCode) throw new ConflictException(`Mã đợt thi ${customCode} đã tồn tại`);
        if (attempt >= 2) throw new ConflictException('Không sinh được mã đợt thi, hãy thử lại');
      }
    }
    await this.record(actor, 'assessment.create', created.id, ip, {
      code: created.code,
      type: created.type,
      subject: subject.code,
      classes: classIds.length,
    });
    return this.getDto(created.id);
  }

  async update(actor: AuthUser, id: string, input: UpdateAssessmentInput, ip?: string): Promise<AssessmentDto> {
    const a = await this.editableAssessment(actor, id);
    const manager = can(actor, 'assessment:manage');
    if (input.entryDeadline !== undefined && !manager) {
      throw new ForbiddenException('Chỉ Ban giám hiệu đặt hạn nhập điểm');
    }
    if (input.testDate && (input.testDate < day(a.semester.startDate) || input.testDate > day(a.semester.endDate))) {
      throw new BadRequestException(`Ngày kiểm tra phải nằm trong ${semesterName(a.semester)}`);
    }
    await this.prisma.assessment.update({
      where: { id: a.id },
      data: {
        testDate: input.testDate ? dateOf(input.testDate) : undefined,
        description: input.description === undefined ? undefined : input.description || null,
        entryDeadline: input.entryDeadline === undefined ? undefined : input.entryDeadline ? new Date(input.entryDeadline) : null,
      },
    });
    await this.record(actor, 'assessment.update', a.id, ip, { code: a.code, fields: Object.keys(input) });
    return this.getDto(a.id);
  }

  async remove(actor: AuthUser, id: string, ip?: string): Promise<void> {
    const a = await this.editableAssessment(actor, id);
    const [history, published] = await Promise.all([
      this.prisma.scoreHistory.count({ where: { assessmentId: a.id } }),
      this.prisma.assessmentClass.count({ where: { assessmentId: a.id, status: 'PUBLISHED' } }),
    ]);
    if (history > 0 || published > 0) {
      throw new ConflictException('Đợt thi đã có điểm hoặc đã công bố, không xoá được (lịch sử điểm phải được giữ)');
    }
    await this.prisma.assessment.delete({ where: { id: a.id } });
    await this.record(actor, 'assessment.delete', a.id, ip, { code: a.code });
  }

  // ───────────── Bảng điểm của một lớp trong đợt ─────────────

  async sheet(actor: AuthUser, assessmentId: string, classId: string): Promise<ScoreSheetDto> {
    return this.buildSheet(actor, await this.access(actor, assessmentId, classId));
  }

  async save(actor: AuthUser, assessmentId: string, classId: string, input: SaveScoresInput, ip?: string) {
    // Chỉ giáo viên nhập điểm (BGH xem mọi điểm nhưng không tự nhập): chặn trước khi đọc đợt thi.
    assertPermission(actor, 'score:enter');
    const ctx = await this.access(actor, assessmentId, classId);
    this.assertCanEdit(ctx);
    await this.limitWrites(actor);

    const students = await this.editableStudents(ctx);
    const seen = new Set<string>();
    const entries: NormalizedEntry[] = input.entries.map((e) => {
      const student = students.get(e.studentId);
      if (!student) throw new BadRequestException('Có học sinh không thuộc lớp của đợt thi này');
      this.assertEditable(student);
      if (seen.has(e.studentId)) throw new BadRequestException(`Học sinh ${student.code} xuất hiện hai lần`);
      seen.add(e.studentId);
      // Môn tính điểm nhận "8,5"; môn đánh giá bằng nhận xét nhận Đạt/Chưa đạt (bước 34).
      const parsed = desiredFromInput(ctx.ac.assessment.subject.gradingType, e);
      if (!parsed.ok) throw new BadRequestException(`${student.code}: ${parsed.error}`);
      return { studentId: BigInt(e.studentId), desired: parsed.desired };
    });

    const result = await this.apply(actor, ctx, entries, 'GRID');
    await this.record(actor, 'score.save', ctx.ac.assessmentId, ip, {
      code: ctx.ac.assessment.code,
      class: className(ctx.ac.class),
      ...result,
    });
    return { ...result, sheet: await this.buildSheet(actor, ctx) };
  }

  async publish(actor: AuthUser, assessmentId: string, classId: string, ip?: string): Promise<ScoreSheetDto> {
    const ctx = await this.access(actor, assessmentId, classId);
    if (!ctx.inScope && !ctx.manager) throw new ForbiddenException(OUT_OF_SCOPE);
    this.assertYearWritable(ctx);
    await this.limitWrites(actor);
    if (ctx.ac.status !== 'PUBLISHED') {
      await this.prisma.assessmentClass.update({
        where: { assessmentId_classId: { assessmentId: ctx.ac.assessmentId, classId: ctx.ac.classId } },
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishedBy: BigInt(actor.id) },
      });
      await this.notifyPublished(ctx);
    }
    const sheet = await this.buildSheet(actor, await this.access(actor, assessmentId, classId));
    await this.record(actor, 'assessment.publish', ctx.ac.assessmentId, ip, {
      code: ctx.ac.assessment.code,
      class: className(ctx.ac.class),
      missing: sheet.counts.missing,
    });
    return sheet;
  }

  // Miễn kiểm tra: chỉ Ban giám hiệu đặt/bỏ (vắng vì lý do ngoài ý muốn thì giáo viên tự ghi trên lưới).
  async setExemption(actor: AuthUser, assessmentId: string, classId: string, studentId: string, input: ExemptionInput, ip?: string) {
    assertPermission(actor, 'assessment:manage');
    const ctx = await this.access(actor, assessmentId, classId);
    this.assertYearWritable(ctx);
    await this.limitWrites(actor);
    const student = (await this.editableStudents(ctx)).get(studentId);
    if (!student) throw new BadRequestException('Học sinh không thuộc lớp của đợt thi này');
    this.assertEditable(student);
    const sid = BigInt(studentId);
    const current = await this.prisma.score.findUnique({ where: { assessmentId_studentId: { assessmentId: ctx.ac.assessmentId, studentId: sid } } });
    if (input.exempt && !input.note?.trim()) throw new BadRequestException('Cần ghi lý do miễn');

    await this.prisma.$transaction(async (tx) => {
      if (input.exempt) {
        const data = { value: null, verdict: null, status: 'EXEMPT' as const, note: input.note!.trim(), enteredBy: BigInt(actor.id), classId: ctx.ac.classId };
        if (current) await tx.score.update({ where: { assessmentId_studentId: { assessmentId: ctx.ac.assessmentId, studentId: sid } }, data });
        else await tx.score.create({ data: { ...data, assessmentId: ctx.ac.assessmentId, studentId: sid } });
        await tx.scoreHistory.create({
          data: this.historyRow(actor, ctx.ac.assessmentId, sid, current ? 'UPDATE' : 'CREATE', current, { value: null, verdict: null, status: 'EXEMPT', note: data.note }, 'EXEMPT', data.note),
        });
      } else if (current?.status === 'EXEMPT') {
        await tx.score.delete({ where: { assessmentId_studentId: { assessmentId: ctx.ac.assessmentId, studentId: sid } } });
        await tx.scoreHistory.create({
          data: this.historyRow(actor, ctx.ac.assessmentId, sid, 'DELETE', current, null, 'EXEMPT', input.note?.trim() || 'Bỏ miễn'),
        });
      }
    });
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'score.exempt',
      targetType: 'user',
      targetId: studentId,
      params: { code: ctx.ac.assessment.code, class: className(ctx.ac.class), exempt: input.exempt },
      ok: true,
      ip,
    });
    return this.buildSheet(actor, ctx);
  }

  // ───────────── Dùng chung với nhập Excel ─────────────

  async access(actor: AuthUser, assessmentId: string, classId: string): Promise<SheetAccess> {
    this.assertAnyScorePermission(actor);
    const aid = parseId(assessmentId);
    const cid = parseId(classId);
    const reader = can(actor, 'score:read:all');
    const manager = can(actor, 'assessment:manage');
    const ac = await this.prisma.assessmentClass.findUnique({
      where: { assessmentId_classId: { assessmentId: aid, classId: cid } },
      include: AC_INCLUDE,
    });
    // Người không được xem mọi điểm không phân biệt được "không tồn tại" với "không phải lớp mình".
    if (!ac) {
      if (reader || manager) throw new NotFoundException('Không tìm thấy lớp của đợt thi');
      throw new ForbiddenException(OUT_OF_SCOPE);
    }
    // Bước 53: qua scoreAccess. Bảng nhập điểm chỉ cho giáo viên được phân công (cả nháp) và BGH; chủ nhiệm xem môn khác ở
    // sổ điểm/bảng tổng hợp (chỉ đã công bố), không mở bảng nhập.
    const read = await scoreAccess(
      this.prisma,
      actor,
      { kind: 'pair', classId: ac.classId, subjectId: ac.assessment.subjectId, semesterId: ac.assessment.semesterId, schoolYearId: ac.assessment.semester.schoolYearId },
      { views: ['TEACHER', 'PRINCIPAL'], manageReads: true, message: OUT_OF_SCOPE },
    );
    const inScope = read.view === 'TEACHER';
    const gate = (await this.calendar.gates([ac.assessment.semesterId])).get(ac.assessment.semesterId.toString());
    const yearClosed = await closedYearName(this.prisma, ac.assessment.semester.schoolYearId);
    return {
      ac,
      inScope,
      manager,
      deadlinePassed: isLocked(ac.assessment, gate) || !!yearClosed,
      effectiveDeadline: effectiveDeadline(ac.assessment, gate),
      semesterLocked: !!gate?.locked,
      yearClosed,
      adjustOpenUntil: yearClosed ? await adjustmentReopenUntil(this.prisma, ac.classId) : null,
    };
  }

  // Năm học đã kết thúc: không nhập, công bố hay miễn được nữa (bước 35). Đợt đã huỷ không nhận điểm (bước 36).
  assertYearWritable(ctx: SheetAccess): void {
    this.assertNotCancelled(ctx);
    if (ctx.yearClosed) throw new ConflictException(closedYearMessage(ctx.yearClosed));
  }

  assertNotCancelled(ctx: Pick<SheetAccess, 'ac'>): void {
    if (ctx.ac.assessment.status === 'CANCELLED') {
      throw new ConflictException(`Đợt ${ctx.ac.assessment.code} đã bị huỷ, không nhập hay sửa điểm được (Ban giám hiệu khôi phục đợt nếu cần)`);
    }
  }

  // ───────────── Huỷ đợt thi nhầm (bước 36) ─────────────

  onCancelChanged(listener: CancelListener): void {
    this.cancelListeners.push(listener);
  }

  setCancelPreviewer(previewer: CancelPreviewer): void {
    this.cancelPreviewer = previewer;
  }

  // Xem trước: đã công bố chưa, bao nhiêu em có điểm, tổng kết đã chốt thay đổi thế nào nếu huỷ.
  async cancelPreview(actor: AuthUser, id: string): Promise<AssessmentCancelPreviewDto> {
    const a = await this.cancellable(actor, id, null, false);
    const studentIds = await this.studentsWithScores(a.id);
    const impact = this.cancelPreviewer
      ? await this.cancelPreviewer({ assessmentId: a.id, semesterId: a.semesterId, studentIds })
      : { finalizedStudents: 0, changedResults: 0, becomeInsufficient: 0, publishedResults: 0 };
    return { published: a.classes.some((c) => c.status === 'PUBLISHED'), studentsWithScores: studentIds.length, ...impact };
  }

  // Huỷ đợt: chưa công bố ở lớp nào thì giáo viên tạo đợt (thường xuyên) hoặc BGH; đã công bố thì chỉ BGH, lý do bắt buộc.
  // Không xoá điểm hay lịch sử; đợt không còn tính vào ĐTB, xếp loại, tiến độ, thống kê. Tổng kết đã chốt tự tính lại.
  async cancel(actor: AuthUser, id: string, input: CancelAssessmentInput, ip?: string): Promise<AssessmentDto> {
    const reason = input.reason?.trim() || null;
    const a = await this.cancellable(actor, id, reason, true);
    if (a.status === 'CANCELLED') throw new ConflictException('Đợt đã bị huỷ');
    const done = await this.prisma.assessment.updateMany({
      where: { id: a.id, status: 'ACTIVE' },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: BigInt(actor.id), cancelReason: reason },
    });
    if (done.count === 0) throw new ConflictException('Đợt đã bị huỷ');
    const studentIds = await this.studentsWithScores(a.id);
    const published = a.classes.filter((c) => c.status === 'PUBLISHED').map((c) => c.classId);
    const notifyIds = published.length
      ? (await this.prisma.score.findMany({ where: { assessmentId: a.id, classId: { in: published } }, select: { studentId: true } })).map((s) => s.studentId)
      : [];
    const affected = await this.emitCancelChange({ assessmentId: a.id, semesterId: a.semesterId, studentIds, actorId: actor.id, reason });
    await this.notifications.notify(
      [
        ...[...new Set(notifyIds.map(String))].map((sid) => ({
          userId: sid,
          title: `Đợt kiểm tra ${a.code} đã được huỷ`,
          body: `Đợt ${a.code} môn ${a.subject.name} (${semesterName(a.semester)}) đã được nhà trường huỷ và không còn tính vào điểm trung bình. Xem lại ở mục Điểm của em.`,
        })),
        ...affected.map((sid) => ({
          userId: sid,
          title: 'Kết quả tổng kết đã được cập nhật',
          body: 'Kết quả tổng kết của em được tính lại do nhà trường huỷ một đợt kiểm tra. Xem ở mục Điểm của em.',
        })),
      ],
      'web',
    );
    await this.record(actor, 'assessment.cancel', a.id, ip, { code: a.code, published: published.length > 0, students: studentIds.length, termUpdated: affected.length, reason });
    return this.getDto(a.id);
  }

  // Khôi phục đợt đã huỷ: chỉ BGH, có lý do; tổng kết đã chốt tính lại như trước khi huỷ.
  async restore(actor: AuthUser, id: string, input: CancelAssessmentInput, ip?: string): Promise<AssessmentDto> {
    assertPermission(actor, 'assessment:manage');
    const reason = input.reason?.trim();
    if (!reason) throw new BadRequestException('Cần ghi lý do khôi phục đợt');
    const a = await this.prisma.assessment.findUnique({ where: { id: parseId(id) }, include: { ...ASSESSMENT_INCLUDE, classes: true } });
    if (!a) throw new NotFoundException('Đợt thi không tồn tại');
    if (a.status !== 'CANCELLED') throw new ConflictException('Đợt không ở trạng thái đã huỷ');
    await this.assertCancelYear(a);
    await this.prisma.assessment.update({ where: { id: a.id }, data: { status: 'ACTIVE', cancelledAt: null, cancelledBy: null, cancelReason: null } });
    const studentIds = await this.studentsWithScores(a.id);
    const affected = await this.emitCancelChange({ assessmentId: a.id, semesterId: a.semesterId, studentIds, actorId: actor.id, reason });
    await this.notifications.notify(
      affected.map((sid) => ({
        userId: sid,
        title: 'Kết quả tổng kết đã được cập nhật',
        body: 'Kết quả tổng kết của em được tính lại do nhà trường khôi phục một đợt kiểm tra. Xem ở mục Điểm của em.',
      })),
      'web',
    );
    await this.record(actor, 'assessment.restore', a.id, ip, { code: a.code, students: studentIds.length, termUpdated: affected.length, reason });
    return this.getDto(a.id);
  }

  // Quyền huỷ: kiểm quyền trước khi tìm bản ghi (người thiếu quyền luôn 403).
  private async cancellable(actor: AuthUser, id: string, reason: string | null, requireReason: boolean) {
    this.assertAnyScorePermission(actor);
    const manager = can(actor, 'assessment:manage');
    const a = await this.prisma.assessment.findUnique({ where: { id: parseId(id) }, include: { ...ASSESSMENT_INCLUDE, classes: true } });
    if (!a) {
      if (manager || can(actor, 'score:read:all')) throw new NotFoundException('Đợt thi không tồn tại');
      throw new ForbiddenException(OUT_OF_SCOPE);
    }
    const published = a.classes.some((c) => c.status === 'PUBLISHED');
    if (!manager) {
      if (published) throw new ForbiddenException('Đợt đã công bố: chỉ Ban giám hiệu huỷ được');
      const own = a.type === 'THUONG_XUYEN' && a.createdBy.toString() === actor.id && can(actor, 'score:enter');
      if (!own) throw new ForbiddenException('Bạn chỉ huỷ được đợt kiểm tra thường xuyên do mình tạo');
    }
    if (requireReason && published && !reason) throw new BadRequestException('Đợt đã công bố: cần ghi lý do huỷ');
    await this.assertCancelYear(a);
    return a;
  }

  // Năm học đã kết thúc: chỉ huỷ/khôi phục khi BGH đang mở lại MỌI lớp của đợt (ngoại lệ `adjustment`, bước 35).
  private async assertCancelYear(a: { semester: { schoolYearId: bigint }; classes: { classId: bigint }[] }): Promise<void> {
    if (!(await closedYearName(this.prisma, a.semester.schoolYearId))) return;
    if (a.classes.length === 0) await assertYearOpen(this.prisma, a.semester.schoolYearId);
    for (const c of a.classes) await assertYearOpen(this.prisma, a.semester.schoolYearId, { kind: 'adjustment', classId: c.classId });
  }

  private async studentsWithScores(assessmentId: bigint): Promise<bigint[]> {
    return (await this.prisma.score.findMany({ where: { assessmentId }, select: { studentId: true }, distinct: ['studentId'] })).map((s) => s.studentId);
  }

  // Tính lại tổng kết đã chốt (listener của term-results); trả em có tổng kết đã công bố bị đổi. Lỗi chỉ ghi log.
  private async emitCancelChange(change: CancelChange): Promise<string[]> {
    const out = new Set<string>();
    for (const listener of this.cancelListeners) {
      try {
        for (const sid of (await listener(change)).publishedStudentIds) out.add(sid.toString());
      } catch (err) {
        this.logger.error(`Không cập nhật được tổng kết sau khi huỷ/khôi phục đợt: ${describeError(err)}`, err instanceof Error ? err.stack : undefined);
      }
    }
    return [...out];
  }

  assertCanEdit(ctx: SheetAccess): void {
    if (!ctx.inScope) throw new ForbiddenException('Chỉ giáo viên được phân công lớp–môn này mới nhập điểm');
    this.assertYearWritable(ctx);
    if (ctx.semesterLocked) {
      throw new ConflictException('Học kỳ đã khoá sổ điểm; muốn sửa cần gửi đề nghị điều chỉnh để Ban giám hiệu duyệt');
    }
    if (ctx.deadlinePassed) {
      throw new ConflictException('Đã quá hạn nhập điểm của đợt thi; muốn sửa cần gửi đề nghị điều chỉnh để Ban giám hiệu duyệt');
    }
  }

  async limitWrites(actor: AuthUser): Promise<void> {
    const { count, retryAfterSec } = await this.limits.increment('score-write', actor.id, 60);
    if (count > SCORE_WRITES_PER_MIN) {
      throw new HttpException(`Bạn lưu điểm quá nhiều lần, vui lòng thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  // Bảng đợt thi–lớp theo học sinh (bước 33): học sinh đang học trong lớp (activeEnrollmentWhere) và học sinh đã rời lớp
  // nhưng còn điểm nhập ở lớp này (giáo viên lớp cũ vẫn xem/sửa trong hạn). Đang học trước, đã rời lớp sau.
  // Năm học đã kết thúc (bước 35): "trong lớp" là em học trọn năm (enrolledThroughYear), nên em lớp 12 đã ra trường
  // vẫn là dòng bình thường của bảng.
  async sheetRoster(ac: { assessmentId: bigint; classId: bigint; assessment: { semester: { schoolYearId: bigint } } }): Promise<SheetStudent[]> {
    const schoolYearId = ac.assessment.semester.schoolYearId;
    const closed = await this.closedYearEnd(schoolYearId);
    const [members, scores] = await Promise.all([
      this.prisma.classEnrollment.findMany({
        where: closed ? enrolledThroughYearWhere(closed, { classId: ac.classId }) : activeEnrollmentWhere({ classId: ac.classId }),
        include: { student: { select: STUDENT_SELECT } },
      }),
      this.prisma.score.findMany({ where: { assessmentId: ac.assessmentId }, include: { class: { select: { ...CLASS_NAME_SELECT } } } }),
    ]);
    const scoreOf = new Map(scores.map((sc) => [sc.studentId.toString(), sc]));
    const memberIds = new Set(members.map((m) => m.studentId.toString()));
    const formerIds = scores.filter((sc) => sc.classId === ac.classId && !memberIds.has(sc.studentId.toString())).map((sc) => sc.studentId);
    const former = formerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: formerIds } },
          select: { ...STUDENT_SELECT, enrollments: { where: { class: { schoolYearId } }, include: { class: { select: { ...CLASS_NAME_SELECT } } } } },
        })
      : [];
    const rows: SheetStudent[] = members.map((m) => {
      const score = scoreOf.get(m.studentId.toString()) ?? null;
      const elsewhere = !!score && score.classId !== ac.classId;
      return {
        id: m.studentId,
        code: m.student.studentProfile?.studentCode ?? '',
        fullName: m.student.fullName,
        current: true,
        mark: null,
        score,
        enteredInClassName: elsewhere ? className(score.class) : null,
        editable: !elsewhere,
      };
    });
    const formerRows: SheetStudent[] = former.map((u) => {
      const e = u.enrollments[0];
      return {
        id: u.id,
        code: u.studentProfile?.studentCode ?? '',
        fullName: u.fullName,
        current: false,
        mark: {
          leftStatus: e && e.status !== 'STUDYING' && !(closed && enrolledThroughYear(e, closed)) ? e.status : null,
          leftAt: e?.leftAt ? day(e.leftAt) : null,
          movedToClassName: e && e.classId !== ac.classId ? className(e.class) : null,
        },
        score: scoreOf.get(u.id.toString()) ?? null,
        enteredInClassName: null,
        editable: true,
      };
    });
    const byName = (a: SheetStudent, b: SheetStudent) => byVietnameseName(a.fullName, b.fullName);
    return [...rows.sort(byName), ...formerRows.sort(byName)];
  }

  // Học sinh có dòng trong bảng (kể cả dòng chỉ xem), khoá theo id dạng chuỗi; ghi điểm phải qua assertEditable.
  async editableStudents(ctx: Pick<SheetAccess, 'ac'>): Promise<Map<string, SheetStudent>> {
    return new Map((await this.sheetRoster(ctx.ac)).map((r) => [r.id.toString(), r]));
  }

  assertEditable(student: SheetStudent): void {
    if (!student.editable) {
      throw new BadRequestException(`${student.code}: điểm của em đã nhập ở lớp ${student.enteredInClassName}, chỉ sửa được ở lớp đó`);
    }
  }

  // Áp các thay đổi trong MỘT transaction; mỗi ô thay đổi sinh một dòng score_history. Điểm do BGH miễn không sửa được.
  async apply(actor: AuthUser, ctx: SheetAccess, entries: NormalizedEntry[], source: WriteSource): Promise<ApplyResult> {
    const result: ApplyResult = { created: 0, updated: 0, deleted: 0, unchanged: 0 };
    const assessmentId = ctx.ac.assessmentId;
    const changed: bigint[] = [];
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = new Map(
          (await tx.score.findMany({ where: { assessmentId, studentId: { in: entries.map((e) => e.studentId) } } })).map((s) => [
            s.studentId.toString(),
            s,
          ]),
        );
        for (const { studentId, desired } of entries) {
          const current = existing.get(studentId.toString()) ?? null;
          const stored = current ? { value: num(current.value), verdict: current.verdict, status: current.status, note: current.note } : null;
          const change = diffScore(stored, desired);
          if (!change) {
            result.unchanged++;
            continue;
          }
          if (current?.status === 'EXEMPT') {
            throw new ConflictException('Có học sinh được Ban giám hiệu miễn, không sửa được điểm của học sinh đó');
          }
          if (change === 'DELETE') {
            await tx.score.delete({ where: { assessmentId_studentId: { assessmentId, studentId } } });
            result.deleted++;
          } else {
            const data = {
              value: desired!.value,
              verdict: desired!.verdict ?? null,
              status: desired!.status,
              note: desired!.note,
              enteredBy: BigInt(actor.id),
              classId: ctx.ac.classId,
            };
            if (change === 'CREATE') {
              await tx.score.create({ data: { ...data, assessmentId, studentId } });
              result.created++;
            } else {
              await tx.score.update({ where: { assessmentId_studentId: { assessmentId, studentId } }, data });
              result.updated++;
            }
          }
          await tx.scoreHistory.create({ data: this.historyRow(actor, assessmentId, studentId, change, current, desired, source, null) });
          changed.push(studentId);
        }
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Điểm vừa được lưu ở nơi khác, hãy tải lại bảng điểm');
      throw err;
    }
    // Bước 37: sửa điểm của lớp–đợt ĐÃ công bố thì báo học sinh (gom, gửi sau 10 phút không còn sửa; không kèm giá trị).
    if (ctx.ac.status === 'PUBLISHED') await this.changes.changed(assessmentId, changed);
    return result;
  }

  async buildSheet(actor: AuthUser, ctx: SheetAccess): Promise<ScoreSheetDto> {
    const { ac } = ctx;
    const [roster, counts] = await Promise.all([
      this.sheetRoster(ac),
      this.classCounts([{ assessmentId: ac.assessmentId, classId: ac.classId }]),
    ]);
    const rows: ScoreRowDto[] = roster.map((st) => {
      const s = st.score;
      return {
        studentId: st.id.toString(),
        studentCode: st.code,
        fullName: st.fullName,
        value: s?.value === null || s?.value === undefined ? null : String(Number(s.value)),
        verdict: s?.verdict ?? null,
        status: (s?.status ?? null) as ScoreStatus | null,
        note: s?.note ?? null,
        updatedAt: s?.updatedAt.toISOString() ?? null,
        mark: st.mark,
        enteredInClassName: st.enteredInClassName,
        editable: st.editable,
      };
    });
    // Sĩ số và đếm chỉ tính học sinh đang học trong lớp.
    const current = rows.filter((_, i) => roster[i]!.current);
    const count = (status: ScoreStatus) => current.filter((r) => r.status === status).length;
    const assessment = this.toDto(ac.assessment, [this.classDto(ac, counts)]);
    return {
      assessment,
      gradingType: ac.assessment.subject.gradingType,
      classId: ac.classId.toString(),
      className: className(ac.class),
      status: ac.status,
      publishedAt: ac.publishedAt?.toISOString() ?? null,
      deadlinePassed: ctx.deadlinePassed,
      effectiveDeadline: ctx.effectiveDeadline?.toISOString() ?? null,
      semesterLocked: ctx.semesterLocked,
      yearClosed: !!ctx.yearClosed,
      adjustOpenUntil: ctx.adjustOpenUntil?.toISOString() ?? null,
      // Đợt đã huỷ (bước 36): chỉ xem.
      canEdit: ctx.inScope && !ctx.deadlinePassed && ac.assessment.status === 'ACTIVE',
      canExempt: can(actor, 'assessment:manage') && !ctx.yearClosed && ac.assessment.status === 'ACTIVE',
      canPublish: (ctx.inScope || ctx.manager) && !ctx.yearClosed && ac.assessment.status === 'ACTIVE',
      rows,
      counts: {
        students: current.length,
        graded: count('GRADED'),
        absent: count('ABSENT'),
        exempt: count('EXEMPT'),
        missing: current.filter((r) => r.status === null).length,
      },
    };
  }

  // ───────────── Nội bộ ─────────────

  // Ngày cuối năm nếu năm học đã kết thúc (để xem lại năm cũ), null nếu năm còn sửa được.
  private async closedYearEnd(schoolYearId: bigint): Promise<Date | null> {
    if (!(await closedYearName(this.prisma, schoolYearId))) return null;
    const year = await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId }, select: { endDate: true } });
    return year?.endDate ?? null;
  }

  private assertAnyScorePermission(actor: AuthUser): void {
    if (!can(actor, 'score:enter') && !can(actor, 'score:read:all') && !can(actor, 'assessment:manage')) {
      assertPermission(actor, 'score:enter');
    }
  }

  // Báo trong cổng học sinh (kênh `web`, KHÔNG qua Telegram) khi có điểm mới được công bố; không kèm giá trị điểm.
  private async notifyPublished(ctx: SheetAccess): Promise<void> {
    // Học sinh đang học trong lớp và học sinh đã rời lớp còn điểm nhập ở lớp này (điểm của em vừa được công bố).
    const students = await this.sheetRoster(ctx.ac);
    const a = ctx.ac.assessment;
    await this.notifications.notify(
      students.map((s) => ({
        userId: s.id,
        title: `Có điểm mới môn ${a.subject.name}`,
        body: `Đợt ${a.code} (${semesterName(a.semester)}) đã được công bố cho lớp ${className(ctx.ac.class)}. Xem ở mục Điểm của em.`,
      })),
      'web',
    );
  }

  // Phân công của giáo viên trong năm (bước 53: một chỗ, `scoreScopes` ở score-access.ts).
  async teacherScopes(actor: AuthUser, schoolYearId: bigint): Promise<AssignmentScope[]> {
    return scoreScopes(this.prisma, actor, schoolYearId);
  }

  private currentSemester<T extends { startDate: Date; endDate: Date }>(semesters: T[]): T | null {
    const today = vnToday();
    return (
      semesters.find((s) => day(s.startDate) <= today && today <= day(s.endDate)) ??
      semesters.filter((s) => day(s.startDate) <= today).at(-1) ??
      semesters[0] ??
      null
    );
  }

  private async semesterOrDefault(semesterId?: string) {
    if (semesterId) {
      const s = await this.prisma.semester.findUnique({ where: { id: parseId(semesterId) } });
      if (!s) throw new NotFoundException('Học kỳ không tồn tại');
      return s;
    }
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    return year ? this.currentSemester(year.semesters) : null;
  }

  // Đợt mà người này được sửa/xoá: BGH mọi đợt; giáo viên chỉ đợt thường xuyên do chính mình tạo, còn trong phạm vi phân công.
  private async editableAssessment(actor: AuthUser, id: string): Promise<AssessmentRow> {
    this.assertAnyScorePermission(actor);
    const a = await this.prisma.assessment.findUnique({ where: { id: parseId(id) }, include: { ...ASSESSMENT_INCLUDE, classes: true } });
    const manager = can(actor, 'assessment:manage');
    if (manager) {
      if (!a) throw new NotFoundException('Đợt thi không tồn tại');
      await assertYearOpen(this.prisma, a.semester.schoolYearId);
      return a;
    }
    const own = !!a && a.type === 'THUONG_XUYEN' && a.createdBy.toString() === actor.id && can(actor, 'score:enter');
    if (!own) throw new ForbiddenException('Bạn chỉ sửa/xoá được đợt kiểm tra thường xuyên do mình tạo');
    const scopes = await this.teacherScopes(actor, a.semester.schoolYearId);
    const covered = a.classes.every((c) =>
      assignmentCovers(scopes, {
        teacherId: actor.id,
        classId: c.classId.toString(),
        subjectId: a.subjectId.toString(),
        schoolYearId: a.semester.schoolYearId.toString(),
        semesterId: a.semesterId.toString(),
      }),
    );
    if (!covered) throw new ForbiddenException(OUT_OF_SCOPE);
    await assertYearOpen(this.prisma, a.semester.schoolYearId);
    return a;
  }

  private async getDto(id: bigint): Promise<AssessmentDto> {
    const a = await this.prisma.assessment.findUniqueOrThrow({
      where: { id },
      include: { ...ASSESSMENT_INCLUDE, classes: { include: { class: { include: { grade: true } } } } },
    });
    const counts = await this.classCounts(a.classes.map((c) => ({ assessmentId: a.id, classId: c.classId })));
    return this.toDto(a, a.classes.map((c) => this.classDto(c, counts)));
  }

  // Sĩ số lớp và số học sinh đã có điểm/ghi chú trong đợt.
  private async classCounts(pairs: { assessmentId: bigint; classId: bigint }[]) {
    const classIds = [...new Set(pairs.map((p) => p.classId))];
    const assessmentIds = [...new Set(pairs.map((p) => p.assessmentId))];
    if (classIds.length === 0) return { students: new Map<string, number>(), entered: new Map<string, number>() };
    // Theo học sinh đang học (bước 33): em chuyển đến đã có điểm ở lớp cũ (đợt chung của khối) vẫn tính là đã có điểm.
    const members = await this.prisma.classEnrollment.findMany({
      where: activeEnrollmentWhere({ classId: { in: classIds } }),
      select: { classId: true, studentId: true },
    });
    const scores = members.length
      ? await this.prisma.score.findMany({
          where: { assessmentId: { in: assessmentIds }, studentId: { in: members.map((m) => m.studentId) } },
          select: { assessmentId: true, studentId: true },
        })
      : [];
    const classOf = new Map(members.map((m) => [m.studentId.toString(), m.classId.toString()]));
    const wanted = new Set(pairs.map((p) => `${p.assessmentId}:${p.classId}`));
    const students = new Map<string, number>();
    for (const m of members) students.set(m.classId.toString(), (students.get(m.classId.toString()) ?? 0) + 1);
    const entered = new Map<string, number>();
    for (const sc of scores) {
      const key = `${sc.assessmentId}:${classOf.get(sc.studentId.toString())}`;
      if (wanted.has(key)) entered.set(key, (entered.get(key) ?? 0) + 1);
    }
    return { students, entered };
  }

  private classDto(
    c: { assessmentId: bigint; classId: bigint; status: 'DRAFT' | 'PUBLISHED'; publishedAt: Date | null; class: ClassNameParts },
    counts: Awaited<ReturnType<ScoresService['classCounts']>>,
  ): AssessmentClassDto {
    return {
      classId: c.classId.toString(),
      className: className(c.class),
      status: c.status,
      publishedAt: c.publishedAt?.toISOString() ?? null,
      students: counts.students.get(c.classId.toString()) ?? 0,
      entered: counts.entered.get(`${c.assessmentId}:${c.classId}`) ?? 0,
    };
  }

  private toDto(a: AssessmentRow, classes: AssessmentClassDto[]): AssessmentDto {
    return {
      id: a.id.toString(),
      code: a.code,
      type: a.type,
      semesterId: a.semesterId.toString(),
      semesterName: semesterName(a.semester),
      schoolYearName: a.semester.schoolYear.name,
      subjectId: a.subjectId.toString(),
      subjectCode: a.subject.code,
      subjectName: a.subject.name,
      gradeLevel: a.gradeLevel,
      testDate: day(a.testDate),
      description: a.description,
      entryDeadline: a.entryDeadline?.toISOString() ?? null,
      createdById: a.createdBy.toString(),
      createdByName: a.creator.fullName,
      createdAt: a.createdAt.toISOString(),
      status: a.status,
      cancelledAt: a.cancelledAt?.toISOString() ?? null,
      cancelledByName: a.canceller?.fullName ?? null,
      cancelReason: a.cancelReason,
      classes: classes.sort((x, y) => x.className.localeCompare(y.className, 'vi')),
    };
  }

  private historyRow(
    actor: AuthUser,
    assessmentId: bigint,
    studentId: bigint,
    action: 'CREATE' | 'UPDATE' | 'DELETE',
    before: { value: Prisma.Decimal | null; verdict: ScoreVerdict | null; status: ScoreStatus } | null,
    after: { value: number | null; verdict?: ScoreVerdict | null; status: ScoreStatus; note: string | null } | null,
    source: WriteSource,
    reason: string | null,
  ): Prisma.ScoreHistoryUncheckedCreateInput {
    return {
      assessmentId,
      studentId,
      action,
      oldValue: before?.value ?? null,
      newValue: after?.value ?? null,
      oldVerdict: before?.verdict ?? null,
      newVerdict: after?.verdict ?? null,
      oldStatus: before?.status ?? null,
      newStatus: after?.status ?? null,
      note: after?.note ?? null,
      reason,
      source,
      changedBy: BigInt(actor.id),
    };
  }

  private record(actor: AuthUser, action: string, assessmentId: bigint, ip: string | undefined, params: Record<string, unknown>) {
    return this.audit.record({
      userId: actor.id,
      channel: 'web',
      action,
      targetType: 'assessment',
      targetId: assessmentId.toString(),
      params,
      ok: true,
      ip,
    });
  }
}
