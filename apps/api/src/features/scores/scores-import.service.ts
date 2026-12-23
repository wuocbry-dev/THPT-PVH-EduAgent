import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ASSESSMENT_TYPE_NAMES, SCORE_IMPORT_MAX_ROWS, type ScoreImportPreviewDto } from '@pvh/shared';
import ExcelJS from 'exceljs';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { RedisService } from '../../infrastructure/queue/redis.service.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { readSheet, safeCell, type RawRow } from '../roster/excel.js';
import { SCORE_COLUMNS, validateScoreRows, valueColumnLabel, type ImportStudent } from './score-import.js';
import { ScoresService, type SheetAccess } from './scores.service.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { className } from '../academic/class-name.js';

const PREVIEW_TTL_SEC = 30 * 60;

interface StoredPreview {
  actorId: string;
  assessmentId: string;
  classId: string;
  raw: RawRow[];
}

// Nhập điểm từ Excel (bước 18): tải mẫu đã điền mã + tên học sinh của lớp → xem trước → xác nhận.
// Cùng cơ chế với nhập danh sách (bước 14): dữ liệu thô giữ trong Redis 30 phút, kiểm tra lại lúc xác nhận.
@Injectable()
export class ScoresImportService {
  constructor(
    private readonly scores: ScoresService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditLogService,
  ) {}

  async template(actor: AuthUser, assessmentId: string, classId: string): Promise<{ file: Buffer; filename: string }> {
    assertPermission(actor, 'score:enter');
    const ctx = await this.scores.access(actor, assessmentId, classId);
    if (!ctx.inScope) throw new ForbiddenException('Chỉ giáo viên được phân công lớp–môn này mới nhập điểm');
    const { assessment, class: cls } = ctx.ac;
    // Mẫu chỉ gồm học sinh nhập được điểm ở lớp này (đang học, hoặc đã rời lớp còn điểm nhập ở đây).
    const students = (await this.scores.sheetRoster(ctx.ac)).filter((s) => s.editable);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Điểm');
    const comment = assessment.subject.gradingType === 'COMMENT';
    sheet.addRow(['STT', ...SCORE_COLUMNS.map((c) => (c.key === 'value' ? valueColumnLabel(assessment.subject.gradingType) : c.label))]);
    sheet.getRow(1).font = { bold: true };
    for (const [i, s] of students.entries()) sheet.addRow([i + 1, safeCell(s.code), safeCell(s.fullName), '', '']);
    [6, 16, 30, 10, 36].forEach((w, i) => (sheet.getColumn(i + 1).width = w));
    if (comment) sheet.getColumn(4).numFmt = '@';
    else sheet.getColumn(4).numFmt = '0.00';

    const info = workbook.addWorksheet('Thông tin');
    info.addRows(
      [
        ['Mã đợt thi', assessment.code],
        ['Loại', ASSESSMENT_TYPE_NAMES[assessment.type]],
        ['Môn', assessment.subject.name],
        ['Lớp', className(cls)],
        ['Học kỳ', `${semesterName(assessment.semester)} – ${assessment.semester.schoolYear.name}`],
        ['Ngày kiểm tra', assessment.testDate.toISOString().slice(0, 10)],
        [
          'Hướng dẫn',
          comment
            ? 'Môn đánh giá bằng nhận xét: cột Đánh giá ghi Đ (Đạt) hoặc CĐ (Chưa đạt). Ô trống được giữ nguyên. Vắng có lý do: để trống, ghi lý do vào cột Ghi chú.'
            : 'Điểm từ 0 đến 10, dùng dấu phẩy hoặc chấm (8,5). Ô trống được giữ nguyên. Vắng có lý do: để trống điểm, ghi lý do vào cột Ghi chú.',
        ],
      ].map((r) => r.map(safeCell)),
    );
    info.getColumn(1).width = 16;
    info.getColumn(2).width = 60;

    const out = await workbook.xlsx.writeBuffer();
    return { file: Buffer.from(out as ArrayBuffer), filename: `diem-${assessment.code}-${className(cls)}.xlsx`.replace(/[^\w.-]/g, '_') };
  }

  // Gọi trước khi đọc file tải lên: chỉ giáo viên (score:enter) trong phạm vi lớp–môn.
  async checkAccess(actor: AuthUser, assessmentId: string, classId: string): Promise<void> {
    assertPermission(actor, 'score:enter');
    await this.scores.access(actor, assessmentId, classId);
  }

  async preview(actor: AuthUser, assessmentId: string, classId: string, file: Buffer, ip?: string): Promise<ScoreImportPreviewDto> {
    assertPermission(actor, 'score:enter');
    const ctx = await this.scores.access(actor, assessmentId, classId);
    this.scores.assertCanEdit(ctx);
    const client = this.redis.client;
    if (!client) throw new ServiceUnavailableException('Nhập điểm từ Excel cần Redis (REDIS_URL) để lưu bản xem trước');
    const raw = await readSheet(file, SCORE_COLUMNS, SCORE_IMPORT_MAX_ROWS);
    if (raw.length === 0) throw new BadRequestException('File không có dòng dữ liệu nào');

    const previewId = randomUUID();
    const stored: StoredPreview = { actorId: actor.id, assessmentId: ctx.ac.assessmentId.toString(), classId: ctx.ac.classId.toString(), raw };
    await client.set(this.redis.key('scores', 'preview', previewId), JSON.stringify(stored), 'EX', PREVIEW_TTL_SEC);

    const rows = (await this.validate(ctx, raw)).map((v) => v.dto);
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'score.import_preview',
      targetType: 'assessment',
      targetId: stored.assessmentId,
      params: { code: ctx.ac.assessment.code, class: className(ctx.ac.class), rows: rows.length, ok: count('ok'), errors: count('error') },
      ok: true,
      ip,
    });
    return {
      previewId,
      assessmentId: stored.assessmentId,
      classId: stored.classId,
      total: rows.length,
      ok: count('ok'),
      skipped: count('skip'),
      errors: count('error'),
      rows,
      expiresAt: new Date(Date.now() + PREVIEW_TTL_SEC * 1000).toISOString(),
    };
  }

  // Mỗi bản xem trước dùng một lần; kiểm tra lại quyền, hạn nhập và danh sách lớp với CSDL hiện tại.
  async confirm(actor: AuthUser, previewId: string, ip?: string) {
    assertPermission(actor, 'score:enter');
    const client = this.redis.client;
    if (!client) throw new ServiceUnavailableException('Nhập điểm từ Excel cần Redis (REDIS_URL)');
    if (!/^[0-9a-f-]{36}$/.test(previewId)) throw new NotFoundException('Bản xem trước không tồn tại hoặc đã hết hạn');
    // Chỉ người tải lên mới dùng được; người khác đoán được id cũng không làm mất bản xem trước của họ.
    const key = this.redis.key('scores', 'preview', previewId);
    const peek = await client.get(key);
    const owner = peek ? (JSON.parse(peek) as StoredPreview).actorId : null;
    const json = owner === actor.id ? await client.getdel(key) : null;
    const stored = json ? (JSON.parse(json) as StoredPreview) : null;
    if (!stored) throw new NotFoundException('Bản xem trước không tồn tại hoặc đã hết hạn, hãy tải file lên lại');
    const ctx = await this.scores.access(actor, stored.assessmentId, stored.classId);
    this.scores.assertCanEdit(ctx);
    await this.scores.limitWrites(actor);

    const validated = await this.validate(ctx, stored.raw);
    const entries = validated.flatMap((v) =>
      v.entry
        ? [{ studentId: BigInt(v.entry.studentId), desired: { value: v.entry.value, verdict: v.entry.verdict, status: v.entry.status, note: v.entry.note } }]
        : [],
    );
    const result = await this.scores.apply(actor, ctx, entries, 'EXCEL');
    const skipped = validated.length - entries.length;
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'score.import',
      targetType: 'assessment',
      targetId: stored.assessmentId,
      params: { code: ctx.ac.assessment.code, class: className(ctx.ac.class), ...result, skipped },
      ok: true,
      ip,
    });
    return { ...result, skipped, sheet: await this.scores.buildSheet(actor, ctx) };
  }

  private async validate(ctx: SheetAccess, raw: RawRow[]) {
    const [students, exempt] = await Promise.all([
      this.scores.sheetRoster(ctx.ac),
      this.prisma.score.findMany({ where: { assessmentId: ctx.ac.assessmentId, status: 'EXEMPT' }, select: { studentId: true } }),
    ]);
    const exemptIds = new Set(exempt.map((e) => e.studentId.toString()));
    const byCode = new Map<string, ImportStudent>(
      [...students.values()]
        .filter((s) => s.code)
        .map((s) => [s.code.toUpperCase(), { id: s.id.toString(), fullName: s.fullName, exempt: exemptIds.has(s.id.toString()) }]),
    );
    return validateScoreRows(raw, byCode, ctx.ac.assessment.subject.gradingType);
  }
}
