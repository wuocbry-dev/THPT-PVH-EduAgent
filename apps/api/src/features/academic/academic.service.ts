import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TIMETABLE_STATUS_NAMES } from '@pvh/shared';
import type {
  ClassDto,
  ClassSessions,
  ClassStudentDto,
  ClassStudentFilter,
  EnrollmentStatus,
  StudentEnrollmentHistoryDto,
  DepartmentDto,
  GradeDto,
  RoomDto,
  SchoolYearDto,
  SemesterDto,
  SubjectDto,
  MyAcademicDto,
  TeacherOptionDto,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { parseFrame } from '../timetable/frame.js';
import type {
  BulkSessionsInput,
  ClassInput,
  ClassQuery,
  DepartmentInput,
  LeaveStudentInput,
  MeQuery,
  RoomInput,
  SchoolYearInput,
  SemesterInput,
  SemesterQuery,
  SubjectInput,
  TransferStudentInput,
  UpdateClassInput,
  UpdateRoomInput,
  UpdateSchoolYearInput,
  UpdateSemesterInput,
  UpdateSubjectInput,
} from './dto/academic.dto.js';
import { activeEnrollmentWhere, enrolledThroughYearWhere } from './enrollment.js';
import { assertYearOpen, closedYearName } from './school-year-guard.js';
import { HOMEROOM_TEACHER_SELECT, homeroomProblem, homeroomProblemText, isHomeroomOf } from './homeroom.js';
import { activeTeacherProfileWhere, activeTeacherWhere } from './teacher.js';
import { ensureCombination, ensureRoomKind, roomKindName, STANDARD_ROOM_KIND } from './catalog.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, CLASS_ORDER, className, classNameOf, classSection, type ClassNameParts } from './class-name.js';

const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (v: string) => new Date(`${v}T00:00:00Z`);
// Ngày hôm nay theo giờ Việt Nam (YYYY-MM-DD).
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const SESSION_NAMES = { MORNING: 'buổi sáng', AFTERNOON: 'buổi chiều' } as const;

const SUBJECT_INCLUDE = { department: true, roomKind: true } satisfies Prisma.SubjectInclude;
const CLASS_INCLUDE = {
  grade: true,
  combination: true,
  schoolYear: true,
  homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT },
  // Sĩ số = học sinh đang học (bước 33).
  _count: { select: { enrollments: { where: { status: 'STUDYING' } } } },
} satisfies Prisma.SchoolClassInclude;
type ClassRow = Prisma.SchoolClassGetPayload<{ include: typeof CLASS_INCLUDE }>;

// Quản lý dữ liệu học vụ gốc (bước 14). Quyền `academic:manage`; mọi thao tác ghi audit `academic.*`.
@Injectable()
export class AcademicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly settings: SettingsService,
  ) {}

  // ───────────── Năm học & học kỳ ─────────────

  async listSchoolYears(actor: AuthUser): Promise<SchoolYearDto[]> {
    assertPermission(actor, 'academic:manage');
    const rows = await this.prisma.schoolYear.findMany({ orderBy: { name: 'desc' } });
    return rows.map(toSchoolYearDto);
  }

  async createSchoolYear(actor: AuthUser, input: SchoolYearInput, ip?: string): Promise<SchoolYearDto> {
    assertPermission(actor, 'academic:manage');
    if (input.isCurrent) await this.assertManualSwitchAllowed(null);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        if (input.isCurrent) await tx.schoolYear.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } });
        return tx.schoolYear.create({
          data: {
            name: input.name,
            startDate: toDate(input.startDate),
            endDate: toDate(input.endDate),
            isCurrent: input.isCurrent ?? false,
          },
        });
      });
      await this.record(actor, 'academic.school_year.create', 'school_year', row.id, ip, { name: row.name });
      return toSchoolYearDto(row);
    } catch (err) {
      throw this.conflictOr(err, 'Năm học đã tồn tại');
    }
  }

  async updateSchoolYear(actor: AuthUser, id: string, input: UpdateSchoolYearInput, ip?: string): Promise<SchoolYearDto> {
    assertPermission(actor, 'academic:manage');
    const current = await this.schoolYearOrThrow(id);
    const start = input.startDate ?? day(current.startDate);
    const end = input.endDate ?? day(current.endDate);
    if (start > end) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
    if (input.isCurrent === false && current.isCurrent) {
      throw new BadRequestException('Cần luôn có một năm học hiện hành: hãy đặt năm khác làm hiện hành');
    }
    if (input.isCurrent && !current.isCurrent) await this.assertManualSwitchAllowed(current.id);
    else if (input.name !== undefined || input.startDate || input.endDate) await assertYearOpen(this.prisma, current.id);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        if (input.isCurrent) {
          await tx.schoolYear.updateMany({ where: { isCurrent: true, id: { not: current.id } }, data: { isCurrent: false } });
        }
        return tx.schoolYear.update({
          where: { id: current.id },
          data: {
            name: input.name,
            startDate: input.startDate ? toDate(input.startDate) : undefined,
            endDate: input.endDate ? toDate(input.endDate) : undefined,
            isCurrent: input.isCurrent,
          },
        });
      });
      await this.record(actor, 'academic.school_year.update', 'school_year', row.id, ip, input);
      return toSchoolYearDto(row);
    } catch (err) {
      throw this.conflictOr(err, 'Năm học đã tồn tại');
    }
  }

  async deleteSchoolYear(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'academic:manage');
    const year = await this.schoolYearOrThrow(id);
    if (year.isCurrent) throw new ConflictException('Không thể xóa năm học hiện hành');
    const classes = await this.prisma.schoolClass.count({ where: { schoolYearId: year.id } });
    if (classes > 0) throw new ConflictException(`Năm học còn ${classes} lớp, hãy xóa lớp trước`);
    await this.prisma.schoolYear.delete({ where: { id: year.id } });
    await this.record(actor, 'academic.school_year.delete', 'school_year', year.id, ip, { name: year.name });
  }

  async listSemesters(actor: AuthUser, query: SemesterQuery): Promise<SemesterDto[]> {
    assertPermission(actor, 'academic:manage');
    const rows = await this.prisma.semester.findMany({
      where: query.schoolYearId ? { schoolYearId: BigInt(query.schoolYearId) } : undefined,
      orderBy: [{ schoolYearId: 'desc' }, { number: 'asc' }],
    });
    return rows.map(toSemesterDto);
  }

  async createSemester(actor: AuthUser, input: SemesterInput, ip?: string): Promise<SemesterDto> {
    assertPermission(actor, 'academic:manage');
    const year = await this.schoolYearOrThrow(input.schoolYearId);
    await assertYearOpen(this.prisma, year.id);
    try {
      const row = await this.prisma.semester.create({
        data: {
          schoolYearId: year.id,
          number: input.number,
          startDate: toDate(input.startDate),
          endDate: toDate(input.endDate),
        },
      });
      await this.record(actor, 'academic.semester.create', 'semester', row.id, ip, { year: year.name, number: row.number });
      return toSemesterDto(row);
    } catch (err) {
      throw this.conflictOr(err, 'Năm học này đã có học kỳ đó');
    }
  }

  async updateSemester(actor: AuthUser, id: string, input: UpdateSemesterInput, ip?: string): Promise<SemesterDto> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.semester.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Không tìm thấy học kỳ');
    await assertYearOpen(this.prisma, current.schoolYearId);
    const start = input.startDate ?? day(current.startDate);
    const end = input.endDate ?? day(current.endDate);
    if (start > end) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
    const row = await this.prisma.semester.update({
      where: { id: current.id },
      data: {
        startDate: input.startDate ? toDate(input.startDate) : undefined,
        endDate: input.endDate ? toDate(input.endDate) : undefined,
      },
    });
    await this.record(actor, 'academic.semester.update', 'semester', row.id, ip, input);
    return toSemesterDto(row);
  }

  async deleteSemester(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.semester.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Không tìm thấy học kỳ');
    await assertYearOpen(this.prisma, current.schoolYearId);
    try {
      await this.prisma.semester.delete({ where: { id: current.id } });
    } catch {
      throw new ConflictException('Học kỳ đang có dữ liệu liên quan, không thể xóa');
    }
    await this.record(actor, 'academic.semester.delete', 'semester', current.id, ip, { number: current.number });
  }

  // ───────────── Khối, tổ, môn, phòng ─────────────

  async listGrades(actor: AuthUser): Promise<GradeDto[]> {
    assertPermission(actor, 'academic:manage');
    const rows = await this.prisma.grade.findMany({ orderBy: { level: 'asc' } });
    return rows.map((g) => ({ id: g.id.toString(), level: g.level, name: g.name }));
  }

  async listDepartments(actor: AuthUser): Promise<DepartmentDto[]> {
    assertPermission(actor, 'academic:manage');
    const rows = await this.prisma.department.findMany({ orderBy: { name: 'asc' } });
    return rows.map((d) => ({ id: d.id.toString(), name: d.name }));
  }

  async createDepartment(actor: AuthUser, input: DepartmentInput, ip?: string): Promise<DepartmentDto> {
    assertPermission(actor, 'academic:manage');
    try {
      const row = await this.prisma.department.create({ data: { name: input.name } });
      await this.record(actor, 'academic.department.create', 'department', row.id, ip, { name: row.name });
      return { id: row.id.toString(), name: row.name };
    } catch (err) {
      throw this.conflictOr(err, 'Tổ chuyên môn đã tồn tại');
    }
  }

  async updateDepartment(actor: AuthUser, id: string, input: DepartmentInput, ip?: string): Promise<DepartmentDto> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.department.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Không tìm thấy tổ chuyên môn');
    try {
      const row = await this.prisma.department.update({ where: { id: current.id }, data: { name: input.name } });
      await this.record(actor, 'academic.department.update', 'department', row.id, ip, input);
      return { id: row.id.toString(), name: row.name };
    } catch (err) {
      throw this.conflictOr(err, 'Tổ chuyên môn đã tồn tại');
    }
  }

  async deleteDepartment(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.department.findUnique({
      where: { id: parseId(id) },
      include: { _count: { select: { subjects: true, teachers: true } } },
    });
    if (!current) throw new NotFoundException('Không tìm thấy tổ chuyên môn');
    const { subjects, teachers } = current._count;
    if (subjects + teachers > 0) {
      throw new ConflictException(`Tổ còn ${subjects} môn và ${teachers} giáo viên, hãy chuyển sang tổ khác trước`);
    }
    await this.prisma.department.delete({ where: { id: current.id } });
    await this.record(actor, 'academic.department.delete', 'department', current.id, ip, { name: current.name });
  }

  async listSubjects(actor: AuthUser): Promise<SubjectDto[]> {
    assertPermission(actor, 'academic:manage');
    const rows = await this.prisma.subject.findMany({ include: SUBJECT_INCLUDE, orderBy: { name: 'asc' } });
    return rows.map(toSubjectDto);
  }

  async createSubject(actor: AuthUser, input: SubjectInput, ip?: string): Promise<SubjectDto> {
    assertPermission(actor, 'academic:manage');
    const departmentId = await this.departmentIdOrNull(input.departmentId);
    const roomKindId = await this.roomKindIdOrNull(input.roomKind);
    try {
      const row = await this.prisma.subject.create({
        data: {
          code: input.code,
          name: input.name,
          departmentId,
          gradingType: input.gradingType,
          isElective: input.isElective,
          roomKindId,
          prefersDouble: input.prefersDouble,
        },
        include: SUBJECT_INCLUDE,
      });
      await this.record(actor, 'academic.subject.create', 'subject', row.id, ip, { code: row.code });
      return toSubjectDto(row);
    } catch (err) {
      throw this.conflictOr(err, 'Mã môn đã tồn tại');
    }
  }

  async updateSubject(actor: AuthUser, id: string, input: UpdateSubjectInput, ip?: string): Promise<SubjectDto> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.subject.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Không tìm thấy môn học');
    // Điểm cũ lưu theo cách đánh giá của môn (điểm số hoặc Đạt/Chưa đạt): đã có đợt kiểm tra thì không đổi (CSDL cũng chặn).
    if (input.gradingType && input.gradingType !== current.gradingType && (await this.prisma.assessment.count({ where: { subjectId: current.id } })) > 0) {
      throw new ConflictException(`Môn ${current.name} đã có đợt kiểm tra, không đổi được cách đánh giá`);
    }
    const departmentId = input.departmentId === undefined ? undefined : await this.departmentIdOrNull(input.departmentId);
    const roomKindId = input.roomKind === undefined ? undefined : await this.roomKindIdOrNull(input.roomKind);
    const row = await this.prisma.subject.update({
      where: { id: current.id },
      data: { name: input.name, departmentId, gradingType: input.gradingType, isElective: input.isElective, roomKindId, prefersDouble: input.prefersDouble },
      include: SUBJECT_INCLUDE,
    });
    await this.record(actor, 'academic.subject.update', 'subject', row.id, ip, input);
    return toSubjectDto(row);
  }

  // Bước 40: loại phòng của môn phải là một loại phòng đang có (không gõ tự do để "Tin học" và "Tin hoc" không thành hai loại).
  private async roomKindIdOrNull(kind: string | null | undefined): Promise<bigint | null> {
    if (!kind) return null;
    const room = await this.prisma.room.findFirst({ where: { roomKind: { name: kind, code: { not: STANDARD_ROOM_KIND } } } });
    if (!room) throw new BadRequestException(`Chưa có phòng nào thuộc loại "${kind}"; hãy chọn trong danh sách loại phòng`);
    return room.roomKindId;
  }

  // Các bước sau (phân công giảng dạy, đợt thi, điểm) phải dùng khoá ngoại không xoá dây chuyền,
  // nên môn đã có dữ liệu sẽ không xóa được (CSDL từ chối → 409 ở đây).
  async deleteSubject(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.subject.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Không tìm thấy môn học');
    try {
      await this.prisma.subject.delete({ where: { id: current.id } });
    } catch {
      throw new ConflictException('Môn học đang có dữ liệu liên quan, không thể xóa');
    }
    await this.record(actor, 'academic.subject.delete', 'subject', current.id, ip, { code: current.code });
  }

  async listRooms(actor: AuthUser): Promise<RoomDto[]> {
    assertPermission(actor, 'academic:manage');
    const rows = await this.prisma.room.findMany({ include: { roomKind: true }, orderBy: { name: 'asc' } });
    return rows.map((r) => ({ id: r.id.toString(), name: r.name, kind: roomKindName(r.roomKind) }));
  }

  async createRoom(actor: AuthUser, input: RoomInput, ip?: string): Promise<RoomDto> {
    assertPermission(actor, 'academic:manage');
    try {
      const row = await this.prisma.room.create({ data: { name: input.name, roomKindId: await ensureRoomKind(this.prisma, input.kind) }, include: { roomKind: true } });
      await this.record(actor, 'academic.room.create', 'room', row.id, ip, { name: row.name });
      return { id: row.id.toString(), name: row.name, kind: roomKindName(row.roomKind) };
    } catch (err) {
      throw this.conflictOr(err, 'Tên phòng đã tồn tại');
    }
  }

  async updateRoom(actor: AuthUser, id: string, input: UpdateRoomInput, ip?: string): Promise<RoomDto> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.room.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Không tìm thấy phòng');
    try {
      const row = await this.prisma.room.update({ where: { id: current.id }, data: { name: input.name, roomKindId: input.kind === undefined ? undefined : await ensureRoomKind(this.prisma, input.kind) }, include: { roomKind: true } });
      await this.record(actor, 'academic.room.update', 'room', row.id, ip, input);
      return { id: row.id.toString(), name: row.name, kind: roomKindName(row.roomKind) };
    } catch (err) {
      throw this.conflictOr(err, 'Tên phòng đã tồn tại');
    }
  }

  async deleteRoom(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'academic:manage');
    const current = await this.prisma.room.findUnique({ where: { id: parseId(id) } });
    if (!current) throw new NotFoundException('Không tìm thấy phòng');
    // Khoá ngoại từ timetable_slots là SET NULL: không chặn ở đây thì các tiết đã xếp lặng lẽ mất phòng.
    const slots = await this.prisma.timetableSlot.count({ where: { roomId: current.id } });
    if (slots > 0) throw new ConflictException(`Phòng đang được xếp ${slots} tiết trong thời khoá biểu, không thể xóa`);
    try {
      await this.prisma.room.delete({ where: { id: current.id } });
    } catch {
      throw new ConflictException('Phòng đang được dùng, không thể xóa');
    }
    await this.record(actor, 'academic.room.delete', 'room', current.id, ip, { name: current.name });
  }

  // ───────────── Lớp ─────────────

  async listClasses(actor: AuthUser, query: ClassQuery): Promise<ClassDto[]> {
    assertPermission(actor, 'academic:manage');
    const schoolYearId = query.schoolYearId ? BigInt(query.schoolYearId) : (await this.currentYear())?.id;
    const rows = await this.prisma.schoolClass.findMany({
      where: schoolYearId ? { schoolYearId } : undefined,
      include: CLASS_INCLUDE,
      orderBy: CLASS_ORDER,
    });
    return rows.map(toClassDto);
  }

  async teacherOptions(actor: AuthUser): Promise<TeacherOptionDto[]> {
    assertPermission(actor, 'academic:manage');
    const rows = await this.prisma.teacherProfile.findMany({
      where: activeTeacherProfileWhere(),
      include: { user: { select: { fullName: true } } },
      orderBy: { teacherCode: 'asc' },
    });
    return rows.map((t) => ({ userId: t.userId.toString(), teacherCode: t.teacherCode, fullName: t.user.fullName }));
  }

  async createClass(actor: AuthUser, input: ClassInput, ip?: string): Promise<ClassDto> {
    assertPermission(actor, 'academic:manage');
    const year = input.schoolYearId ? await this.schoolYearOrThrow(input.schoolYearId) : await this.currentYear();
    if (!year) throw new BadRequestException('Chưa có năm học hiện hành');
    await assertYearOpen(this.prisma, year.id);
    const grade = await this.prisma.grade.findUnique({ where: { level: input.gradeLevel } });
    if (!grade) throw new BadRequestException('Khối không tồn tại');
    const section = classSection(input.name, grade.level);
    const homeroomTeacherId = await this.teacherIdOrNull(input.homeroomTeacherId);
    try {
      const row = await this.prisma.schoolClass.create({
        data: {
          section,
          gradeId: grade.id,
          schoolYearId: year.id,
          combinationId: await ensureCombination(this.prisma, input.subjectCombo),
          homeroomTeacherId,
          sessions: input.sessions,
        },
        include: CLASS_INCLUDE,
      });
      await this.record(actor, 'academic.class.create', 'class', row.id, ip, { name: className(row), year: year.name });
      return toClassDto(row);
    } catch (err) {
      throw this.conflictOr(err, `Lớp ${input.name} đã có trong năm học ${year.name}`);
    }
  }

  async updateClass(actor: AuthUser, id: string, input: UpdateClassInput, ip?: string): Promise<ClassDto> {
    assertPermission(actor, 'academic:manage');
    const current = await this.classOrThrow(id);
    await assertYearOpen(this.prisma, current.schoolYearId);
    const homeroomTeacherId =
      input.homeroomTeacherId === undefined
        ? undefined
        : // Giữ nguyên chủ nhiệm hiện tại thì không kiểm lại (sửa tên lớp không bị chặn vì chủ nhiệm vừa bị khoá).
          input.homeroomTeacherId !== null && current.homeroomTeacherId?.toString() === input.homeroomTeacherId
          ? current.homeroomTeacherId
          : await this.teacherIdOrNull(input.homeroomTeacherId);
    if (input.sessions) await this.assertSessionsFree([current], input.sessions);
    try {
      const row = await this.prisma.schoolClass.update({
        where: { id: current.id },
        data: { section: input.name === undefined ? undefined : classSection(input.name, current.grade.level), combinationId: input.subjectCombo === undefined ? undefined : await ensureCombination(this.prisma, input.subjectCombo), homeroomTeacherId, sessions: input.sessions },
        include: CLASS_INCLUDE,
      });
      await this.record(actor, 'academic.class.update', 'class', row.id, ip, input);
      return toClassDto(row);
    } catch (err) {
      throw this.conflictOr(err, 'Tên lớp đã có trong năm học này');
    }
  }

  // Chỉnh buổi học (sáng/chiều/cả hai) hàng loạt theo khối hoặc danh sách lớp trong một năm học.
  async setSessionsBulk(actor: AuthUser, input: BulkSessionsInput, ip?: string): Promise<{ updated: number }> {
    assertPermission(actor, 'academic:manage');
    const year = input.schoolYearId ? await this.schoolYearOrThrow(input.schoolYearId) : await this.currentYear();
    if (!year) throw new BadRequestException('Chưa có năm học hiện hành');
    await assertYearOpen(this.prisma, year.id);
    const classes = await this.prisma.schoolClass.findMany({
      where: {
        schoolYearId: year.id,
        grade: input.gradeLevel === undefined ? undefined : { level: input.gradeLevel },
        id: input.classIds ? { in: input.classIds.map((id) => BigInt(id)) } : undefined,
      },
      select: { id: true, ...CLASS_NAME_SELECT, sessions: true },
    });
    // Tất cả hoặc không: một lớp còn tiết ở buổi bị bỏ thì không lớp nào bị đổi.
    await this.assertSessionsFree(classes, input.sessions);
    const { count } = await this.prisma.schoolClass.updateMany({
      where: { id: { in: classes.map((c) => c.id) } },
      data: { sessions: input.sessions },
    });
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'academic.class.sessions',
      params: { year: year.name, gradeLevel: input.gradeLevel, classes: input.classIds?.length, sessions: input.sessions, updated: count },
      ok: true,
      ip,
    });
    return { updated: count };
  }

  async deleteClass(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'academic:manage');
    const current = await this.classOrThrow(id);
    await assertYearOpen(this.prisma, current.schoolYearId);
    // Kể cả học sinh đã nghỉ: lịch sử trong lớp phải giữ.
    const enrolled = await this.prisma.classEnrollment.count({ where: { classId: current.id } });
    if (enrolled > 0) {
      throw new ConflictException(`Lớp còn ${enrolled} học sinh, hãy chuyển học sinh sang lớp khác trước`);
    }
    try {
      await this.prisma.schoolClass.delete({ where: { id: current.id } });
    } catch {
      throw new ConflictException('Lớp đang có dữ liệu liên quan, không thể xóa');
    }
    await this.record(actor, 'academic.class.delete', 'class', current.id, ip, { name: className(current) });
  }

  // Quản lý học vụ hoặc giáo viên chủ nhiệm của đúng lớp đó.
  // Mặc định chỉ học sinh đang học; "left" = đã nghỉ/chuyển trường khi đang ở lớp này; "all" = cả hai.
  async listClassStudents(actor: AuthUser, id: string, filter: ClassStudentFilter = 'studying'): Promise<ClassStudentDto[]> {
    // Kiểm tra quyền trước khi tìm lớp: người không phải chủ nhiệm luôn nhận 403, không dò được lớp nào tồn tại.
    if (!can(actor, 'academic:manage') && !(await isHomeroomOf(this.prisma, actor, parseId(id)))) {
      assertPermission(actor, 'academic:manage');
    }
    const cls = await this.classOrThrow(id);
    // Năm học đã kết thúc (bước 35): "đang học" là em học trọn năm (kể cả đã ra trường), "đã rời" là em rời trước cuối năm.
    const closedEnd = (await closedYearName(this.prisma, cls.schoolYearId)) ? cls.schoolYear.endDate : null;
    const where: Prisma.ClassEnrollmentWhereInput =
      filter === 'studying'
        ? closedEnd
          ? enrolledThroughYearWhere(closedEnd, { classId: cls.id })
          : activeEnrollmentWhere({ classId: cls.id })
        : filter === 'left'
          ? closedEnd
            ? { classId: cls.id, status: { in: ['TRANSFERRED_OUT', 'DROPPED'] }, OR: [{ leftAt: null }, { leftAt: { lte: closedEnd } }] }
            : { classId: cls.id, status: { not: 'STUDYING' as const } }
          : { classId: cls.id };
    const rows = await this.prisma.classEnrollment.findMany({
      where,
      include: { student: { include: { studentProfile: true } } },
    });
    const transfers = await this.prisma.classTransfer.groupBy({
      by: ['studentId'],
      where: { fromClass: { schoolYearId: cls.schoolYearId }, studentId: { in: rows.map((r) => r.studentId) } },
      _count: { _all: true },
    });
    const transferCount = new Map(transfers.map((t) => [t.studentId.toString(), t._count._all]));
    // Lần đăng nhập thành công gần nhất (nhật ký auth.login) để chủ nhiệm biết em nào chưa vào hệ thống.
    const logins = await this.prisma.auditLog.groupBy({
      by: ['userId'],
      where: { action: 'auth.login', userId: { in: rows.map((r) => r.studentId) }, payload: { path: ['ok'], equals: true } },
      _max: { createdAt: true },
    });
    const lastLogin = new Map(logins.map((l) => [l.userId?.toString(), l._max.createdAt]));
    return rows
      .filter((r) => r.student.studentProfile)
      .map((r) => {
        const profile = r.student.studentProfile!;
        return {
          userId: r.student.id.toString(),
          studentCode: profile.studentCode,
          fullName: r.student.fullName,
          birthDate: profile.birthDate ? day(profile.birthDate) : null,
          gender: profile.gender,
          status: r.student.status,
          lastLoginAt: lastLogin.get(r.student.id.toString())?.toISOString() ?? null,
          enrollmentStatus: r.status,
          leftAt: r.leftAt ? day(r.leftAt) : null,
          enrollmentNote: r.note,
          transfers: transferCount.get(r.studentId.toString()) ?? 0,
        };
      })
      .sort((a, b) => a.studentCode.localeCompare(b.studentCode));
  }

  // Chuyển lớp trong cùng năm học của lớp đích (một học sinh chỉ thuộc một lớp mỗi năm học). Ghi class_transfers trong
  // cùng transaction; điểm đã nhập giữ nguyên lớp lúc nhập (sổ điểm đọc theo học sinh, bước 33).
  async transferStudent(actor: AuthUser, userId: string, input: TransferStudentInput, ip?: string): Promise<void> {
    assertPermission(actor, 'academic:manage');
    const target = await this.classOrThrow(input.classId);
    const student = await this.prisma.studentProfile.findUnique({ where: { userId: parseId(userId) } });
    if (!student) throw new NotFoundException('Không tìm thấy học sinh');
    const existing = await this.prisma.classEnrollment.findFirst({ where: { studentId: student.userId, class: { schoolYearId: target.schoolYearId } }, include: { class: { include: { grade: true } } } });
    if (existing?.classId === target.id) throw new BadRequestException('Học sinh đã ở lớp này');
    if (existing && existing.status !== 'STUDYING') {
      throw new ConflictException('Học sinh đã nghỉ học hoặc chuyển trường; hãy cho em học lại trước khi chuyển lớp');
    }
    const crossGrade = !!existing && existing.class.gradeId !== target.gradeId;
    if (existing && crossGrade && !input.confirmCrossGrade) {
      throw new ConflictException(
        `Lớp ${className(target)} thuộc khối ${target.grade.level}, khác khối ${existing.class.grade.level} của lớp ${className(existing.class)}. ` +
          'Điểm đã nhập vẫn giữ ở lớp cũ; các đợt thi chung của khối mới em sẽ được nhập ở lớp mới. Hãy xác nhận chuyển khác khối.',
      );
    }
    const effective = input.effectiveDate ?? vnToday();
    if (existing && (effective < day(target.schoolYear.startDate) || effective > day(target.schoolYear.endDate))) {
      throw new BadRequestException(`Ngày chuyển lớp phải trong năm học ${target.schoolYear.name}`);
    }
    await this.prisma.$transaction(async (tx) => {
      if (existing) await tx.classEnrollment.update({ where: { id: existing.id }, data: { classId: target.id } });
      else await tx.classEnrollment.create({ data: { studentId: student.userId, classId: target.id } });
      // Lần xếp lớp đầu tiên không phải chuyển lớp.
      if (existing) {
        await tx.classTransfer.create({
          data: {
            studentId: student.userId,
            fromClassId: existing.classId,
            toClassId: target.id,
            effectiveDate: toDate(effective),
            reason: input.reason ?? null,
            performedBy: BigInt(actor.id),
          },
        });
      }
    });
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'academic.student.transfer',
      targetType: 'user',
      targetId: student.userId.toString(),
      params: { studentCode: student.studentCode, fromClass: classNameOf(existing?.class) ?? null, toClass: className(target), crossGrade },
      ok: true,
      ip,
    });
  }

  // Cho nghỉ học / chuyển trường (bước 33): giữ bản ghi trong lớp và điểm, chỉ đổi trạng thái; tuỳ chọn khoá tài khoản ngay.
  async leaveStudent(actor: AuthUser, userId: string, input: LeaveStudentInput, ip?: string): Promise<StudentEnrollmentHistoryDto> {
    assertPermission(actor, 'academic:manage');
    const { student, enrollment, year } = await this.currentEnrollmentOrThrow(userId);
    if (enrollment.status !== 'STUDYING') throw new ConflictException('Học sinh đã không còn học ở lớp này');
    if (input.leftAt < day(year.startDate) || input.leftAt > day(year.endDate)) {
      throw new BadRequestException(`Ngày nghỉ phải trong năm học ${year.name}`);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.classEnrollment.update({
        where: { id: enrollment.id },
        data: { status: input.status, leftAt: toDate(input.leftAt), note: input.note },
      });
      if (input.lockAccount) {
        await tx.user.update({ where: { id: student.userId }, data: { status: 'LOCKED' } });
        // Khoá xong thì đăng xuất mọi phiên (access token tự vô hiệu vì guard đọc lại CSDL).
        await tx.userToken.updateMany({ where: { purpose: 'REFRESH', userId: student.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      }
    });
    // Audit chỉ ghi mã học sinh và lớp (không ghi lý do).
    await this.record(actor, 'academic.student.leave', 'user', student.userId, ip, { studentCode: student.studentCode, class: className(enrollment.class) });
    if (input.lockAccount) await this.record(actor, 'user.lock', 'user', student.userId, ip, { studentCode: student.studentCode });
    return this.historyOf(student.userId);
  }

  // Học lại: đưa về "đang học". Tài khoản đã khoá thì vẫn khoá (mở khoá ở trang Người dùng).
  async returnStudent(actor: AuthUser, userId: string, ip?: string): Promise<StudentEnrollmentHistoryDto> {
    assertPermission(actor, 'academic:manage');
    const { student, enrollment } = await this.currentEnrollmentOrThrow(userId);
    if (enrollment.status === 'STUDYING') throw new ConflictException('Học sinh đang học, không cần cho học lại');
    await this.prisma.classEnrollment.update({ where: { id: enrollment.id }, data: { status: 'STUDYING', leftAt: null, note: null } });
    await this.record(actor, 'academic.student.return', 'user', student.userId, ip, { studentCode: student.studentCode, class: className(enrollment.class) });
    return this.historyOf(student.userId);
  }

  // Trạng thái và lịch sử chuyển lớp của học sinh: quản lý học vụ, hoặc chủ nhiệm lớp hiện tại của em.
  async studentHistory(actor: AuthUser, userId: string): Promise<StudentEnrollmentHistoryDto> {
    const sid = parseId(userId);
    if (!can(actor, 'academic:manage')) {
      const year = await this.currentYear();
      const enrollment = year
        ? await this.prisma.classEnrollment.findFirst({ where: { studentId: sid, class: { schoolYearId: year.id } } })
        : null;
      if (!enrollment || !(await isHomeroomOf(this.prisma, actor, enrollment.classId))) {
        throw new ForbiddenException('Bạn chỉ xem được học sinh lớp mình chủ nhiệm');
      }
    }
    if (!(await this.prisma.studentProfile.findUnique({ where: { userId: sid } }))) throw new NotFoundException('Không tìm thấy học sinh');
    return this.historyOf(sid);
  }

  // Thông tin học vụ của chính mình: ai đăng nhập cũng gọi được, chỉ trả dữ liệu của bản thân.
  // Bước 35: học sinh không có lớp ở năm hiện hành thì trạng thái lấy theo năm gần nhất (ra trường, nghỉ học) hoặc
  // "chờ xếp lớp" (em còn đang học ở năm đã kết thúc, chờ kết quả kiểm tra lại); lớp chủ nhiệm theo năm đang xem.
  async me(actor: AuthUser, q: MeQuery = {}): Promise<MyAcademicDto> {
    const userId = BigInt(actor.id);
    const year = await this.currentYear();
    const homeroomYearId = q.schoolYearId ? parseId(q.schoolYearId) : year?.id;
    const [student, teacher, enrollment, homerooms] = await Promise.all([
      this.prisma.studentProfile.findUnique({ where: { userId } }),
      this.prisma.teacherProfile.findUnique({ where: { userId } }),
      year
        ? this.prisma.classEnrollment.findFirst({
            where: { studentId: userId, class: { schoolYearId: year.id } },
            include: { class: { include: { grade: true, homeroomTeacher: { select: { fullName: true } } } } },
          })
        : null,
      homeroomYearId
        ? this.prisma.schoolClass.findMany({
            where: { homeroomTeacherId: userId, schoolYearId: homeroomYearId },
            include: {
              grade: true,
              _count: { select: { enrollments: { where: homeroomYearId === year?.id ? activeEnrollmentWhere() : { status: { in: ['STUDYING', 'GRADUATED'] } } } } },
            },
            orderBy: CLASS_ORDER,
          })
        : [],
    ]);
    let lastSchoolYearName: string | null = null;
    let pendingPlacement = false;
    let fallback: { status: EnrollmentStatus; leftAt: Date | null } | null = null;
    if (student && !enrollment) {
      const last = await this.prisma.classEnrollment.findFirst({
        where: { studentId: userId },
        include: { class: { include: { grade: true, schoolYear: true } } },
        orderBy: { class: { schoolYear: { startDate: 'desc' } } },
      });
      if (last && (!year || last.class.schoolYear.startDate < year.startDate)) {
        lastSchoolYearName = last.class.schoolYear.name;
        if (last.status === 'STUDYING') pendingPlacement = true;
        else fallback = { status: last.status, leftAt: last.leftAt };
      }
    }
    return {
      studentCode: student?.studentCode ?? null,
      teacherCode: teacher?.teacherCode ?? null,
      schoolYearName: year?.name ?? null,
      className: classNameOf(enrollment?.class) ?? null,
      homeroomTeacherName: enrollment?.class.homeroomTeacher?.fullName ?? null,
      enrollmentStatus: enrollment?.status ?? fallback?.status ?? null,
      leftAt: enrollment?.leftAt ? day(enrollment.leftAt) : fallback?.leftAt ? day(fallback.leftAt) : null,
      lastSchoolYearName,
      pendingPlacement,
      homeroomClasses: homerooms.map((c) => ({ id: c.id.toString(), name: className(c), studentCount: c._count.enrollments })),
    };
  }

  // ───────────── Hỗ trợ ─────────────

  private currentYear() {
    return this.prisma.schoolYear.findFirst({ where: { isCurrent: true } });
  }

  // Bước 35 (lỗi Y1): đặt năm khác làm hiện hành bằng tay khi năm hiện hành đã có lớp làm học sinh mất lớp, giáo viên
  // mất phân công. Khi đó phải dùng trình hướng dẫn "Kết thúc năm học". Năm hiện hành còn trống (chưa dựng lớp) thì vẫn đổi được.
  private async assertManualSwitchAllowed(targetId: bigint | null): Promise<void> {
    const current = await this.currentYear();
    if (!current || current.id === targetId) return;
    const classes = await this.prisma.schoolClass.count({ where: { schoolYearId: current.id } });
    if (classes > 0) {
      throw new ConflictException(
        `Năm học ${current.name} đang có ${classes} lớp: hãy dùng trình hướng dẫn "Kết thúc năm học" để chuyển năm (lên lớp, ra trường, chép phân công)`,
      );
    }
  }

  private async currentEnrollmentOrThrow(userId: string) {
    const student = await this.prisma.studentProfile.findUnique({ where: { userId: parseId(userId) } });
    if (!student) throw new NotFoundException('Không tìm thấy học sinh');
    const year = await this.currentYear();
    if (!year) throw new BadRequestException('Chưa có năm học hiện hành');
    const enrollment = await this.prisma.classEnrollment.findFirst({
      where: { studentId: student.userId, class: { schoolYearId: year.id } },
      include: { class: { include: { grade: true } } },
    });
    if (!enrollment) throw new ConflictException(`Học sinh chưa được xếp lớp trong năm học ${year.name}`);
    return { student, enrollment, year };
  }

  private async historyOf(studentId: bigint): Promise<StudentEnrollmentHistoryDto> {
    const year = await this.currentYear();
    const [user, enrollment, transfers] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: studentId }, include: { studentProfile: true } }),
      year
        ? this.prisma.classEnrollment.findFirst({
            where: { studentId, class: { schoolYearId: year.id } },
            include: { class: { include: { grade: true } } },
          })
        : null,
      this.prisma.classTransfer.findMany({
        where: { studentId },
        include: { fromClass: { include: { grade: true, schoolYear: true } }, toClass: { include: { grade: true } }, actor: { select: { fullName: true } } },
        orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return {
      userId: studentId.toString(),
      studentCode: user.studentProfile?.studentCode ?? '',
      fullName: user.fullName,
      className: classNameOf(enrollment?.class) ?? null,
      enrollmentStatus: enrollment?.status ?? null,
      leftAt: enrollment?.leftAt ? day(enrollment.leftAt) : null,
      enrollmentNote: enrollment?.note ?? null,
      transfers: transfers.map((t) => ({
        id: t.id.toString(),
        schoolYearName: t.fromClass.schoolYear.name,
        fromClassId: t.fromClassId.toString(),
        fromClassName: className(t.fromClass),
        toClassId: t.toClassId.toString(),
        toClassName: className(t.toClass),
        effectiveDate: day(t.effectiveDate),
        reason: t.reason,
        performedByName: t.actor?.fullName ?? null,
        createdAt: t.createdAt.toISOString(),
      })),
    };
  }

  // Đổi buổi học (K1): lớp còn tiết thuộc buổi bị bỏ trong bản nháp hoặc bản đã công bố còn hiệu lực thì báo 409.
  private async assertSessionsFree(classes: (ClassNameParts & { id: bigint; sessions: ClassSessions })[], sessions: ClassSessions): Promise<void> {
    if (sessions === 'BOTH') return;
    const changing = classes.filter((c) => c.sessions !== sessions);
    if (changing.length === 0) return;
    const dropped = sessions === 'MORNING' ? 'AFTERNOON' : 'MORNING';
    const frame = parseFrame(await this.settings.effective('timetable.frame'));
    const periods = frame.periods.filter((p) => p.session === dropped).map((p) => p.no);
    if (periods.length === 0) return;
    const slots = await this.prisma.timetableSlot.findMany({
      where: { classId: { in: changing.map((c) => c.id) }, period: { in: periods }, timetable: { status: { in: ['DRAFT', 'PUBLISHED'] } } },
      select: { classId: true, timetable: { select: { id: true, name: true, status: true, semesterId: true, effectiveDate: true } } },
    });
    if (slots.length === 0) return;
    // Bản đã công bố bị một bản công bố mới hơn (đã tới ngày hiệu lực) thay thế thì không còn hiệu lực.
    const published = await this.prisma.timetable.findMany({
      where: { status: 'PUBLISHED', semesterId: { in: [...new Set(slots.map((s) => s.timetable.semesterId))] }, effectiveDate: { lte: toDate(vnToday()) } },
      select: { semesterId: true, effectiveDate: true },
    });
    const latest = new Map<string, number>();
    for (const t of published) {
      const key = t.semesterId.toString();
      latest.set(key, Math.max(latest.get(key) ?? 0, t.effectiveDate!.getTime()));
    }
    const nameOf = new Map(changing.map((c) => [c.id.toString(), className(c)]));
    const counts = new Map<string, { className: string; name: string; status: keyof typeof TIMETABLE_STATUS_NAMES; count: number }>();
    for (const { classId, timetable: t } of slots) {
      if (t.status === 'PUBLISHED' && t.effectiveDate && t.effectiveDate.getTime() < (latest.get(t.semesterId.toString()) ?? 0)) continue;
      const key = `${classId}:${t.id}`;
      const item = counts.get(key) ?? { className: nameOf.get(classId.toString()) ?? '', name: t.name, status: t.status, count: 0 };
      item.count++;
      counts.set(key, item);
    }
    if (counts.size === 0) return;
    const details = [...counts.values()]
      .sort((a, b) => a.className.localeCompare(b.className, 'vi') || a.name.localeCompare(b.name, 'vi'))
      .map((c) => `Lớp ${c.className} còn ${c.count} tiết ${SESSION_NAMES[dropped]} trong "${c.name}" (${TIMETABLE_STATUS_NAMES[c.status].toLowerCase()})`);
    throw new ConflictException(`Không đổi được buổi học: ${details.join('; ')}. Hãy gỡ các tiết này khỏi thời khoá biểu trước.`);
  }

  private async schoolYearOrThrow(id: string) {
    const year = await this.prisma.schoolYear.findUnique({ where: { id: parseId(id) } });
    if (!year) throw new NotFoundException('Không tìm thấy năm học');
    return year;
  }

  private async classOrThrow(id: string): Promise<ClassRow> {
    const cls = await this.prisma.schoolClass.findUnique({ where: { id: parseId(id) }, include: CLASS_INCLUDE });
    if (!cls) throw new NotFoundException('Không tìm thấy lớp');
    return cls;
  }

  private async departmentIdOrNull(id: string | null | undefined): Promise<bigint | null> {
    if (!id) return null;
    const dep = await this.prisma.department.findUnique({ where: { id: parseId(id) } });
    if (!dep) throw new BadRequestException('Tổ chuyên môn không tồn tại');
    return dep.id;
  }

  private async teacherIdOrNull(id: string | null | undefined): Promise<bigint | null> {
    if (!id) return null;
    const teacher = await this.prisma.user.findFirst({ where: activeTeacherWhere({ id: parseId(id) }), select: { id: true } });
    if (!teacher) throw new BadRequestException('Giáo viên chủ nhiệm phải là giáo viên (có hồ sơ giáo viên, vai trò Giáo viên, chưa khoá)');
    return teacher.id;
  }

  private conflictOr(err: unknown, message: string): unknown {
    return isUniqueViolation(err) ? new ConflictException(message) : err;
  }

  private record(
    actor: AuthUser,
    action: string,
    targetType: string,
    targetId: bigint,
    ip: string | undefined,
    params: unknown,
  ): Promise<void> {
    return this.audit.record({
      userId: actor.id,
      channel: 'web',
      action,
      targetType,
      targetId: targetId.toString(),
      params,
      ok: true,
      ip,
    });
  }
}

function toSchoolYearDto(y: { id: bigint; name: string; startDate: Date; endDate: Date; isCurrent: boolean }): SchoolYearDto {
  return { id: y.id.toString(), name: y.name, startDate: day(y.startDate), endDate: day(y.endDate), isCurrent: y.isCurrent };
}

function toSemesterDto(s: { id: bigint; schoolYearId: bigint; number: number; startDate: Date; endDate: Date }): SemesterDto {
  return {
    id: s.id.toString(),
    schoolYearId: s.schoolYearId.toString(),
    number: s.number,
    name: semesterName(s),
    startDate: day(s.startDate),
    endDate: day(s.endDate),
  };
}

function toSubjectDto(s: {
  id: bigint;
  code: string;
  name: string;
  departmentId: bigint | null;
  gradingType: 'SCORE' | 'COMMENT';
  isElective: boolean;
  roomKind: { code: string; name: string } | null;
  prefersDouble: boolean;
  department: { name: string } | null;
}): SubjectDto {
  return {
    id: s.id.toString(),
    code: s.code,
    name: s.name,
    departmentId: s.departmentId?.toString() ?? null,
    departmentName: s.department?.name ?? null,
    gradingType: s.gradingType,
    isElective: s.isElective,
    roomKind: s.roomKind ? roomKindName(s.roomKind) : null,
    prefersDouble: s.prefersDouble,
  };
}

function toClassDto(c: ClassRow): ClassDto {
  return {
    id: c.id.toString(),
    name: className(c),
    gradeId: c.gradeId.toString(),
    gradeLevel: c.grade.level,
    schoolYearId: c.schoolYearId.toString(),
    schoolYearName: c.schoolYear.name,
    subjectCombo: c.combination?.name ?? null,
    homeroomTeacherId: c.homeroomTeacherId?.toString() ?? null,
    homeroomTeacherName: c.homeroomTeacher?.fullName ?? null,
    homeroomProblem: homeroomProblem(c),
    homeroomProblemText: homeroomProblemText(c),
    studentCount: c._count.enrollments,
    sessions: c.sessions,
  };
}
