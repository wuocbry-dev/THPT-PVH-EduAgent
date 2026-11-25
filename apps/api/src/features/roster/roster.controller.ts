import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ROSTER_KINDS, ROSTER_MAX_BYTES, XLSX_MIME, type RosterKind } from '@pvh/shared';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { assertPermission, can } from '../../common/guards/permission.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { readLimitedBody } from '../../common/utils/read-limited-body.js';
import { addStudentSchema, type AddStudentInput } from './dto/roster.dto.js';
import { buildTemplate } from './excel.js';
import { RosterService } from './roster.service.js';

function parseKind(value: string): RosterKind {
  const kind = value.toUpperCase();
  if (!(ROSTER_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('Loại danh sách phải là student hoặc teacher');
  return kind as RosterKind;
}

// Nhập danh sách giáo viên/học sinh từ Excel và phát hành mã kích hoạt (bước 14).
@Controller('roster')
export class RosterController {
  constructor(private readonly roster: RosterService) {}

  @Get('templates/:kind')
  async template(@CurrentUser() user: AuthUser, @Param('kind') kind: string) {
    // Bước 48: người thêm học sinh theo lớp (`academic:manage`) tải được mẫu học sinh; mẫu giáo viên vẫn cần `student:import`.
    if (!can(user, 'student:import') && !can(user, 'academic:manage')) assertPermission(user, 'student:import');
    const parsed = parseKind(kind);
    if (parsed === 'TEACHER' || !can(user, 'academic:manage')) assertPermission(user, 'student:import');
    return new StreamableFile(await buildTemplate(parsed), {
      type: XLSX_MIME,
      disposition: `attachment; filename="mau-nhap-${parsed === 'STUDENT' ? 'hoc-sinh' : 'giao-vien'}.xlsx"`,
    });
  }

  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('import/:kind/preview')
  @HttpCode(200)
  async preview(
    @CurrentUser() user: AuthUser,
    @Param('kind') kind: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertPermission(user, 'student:import');
    const parsed = parseKind(kind);
    const file = await readLimitedBody(req, res, ROSTER_MAX_BYTES);
    if (file.length === 0) throw new BadRequestException('Chưa chọn file Excel');
    return this.roster.preview(user, parsed, file, req.ip);
  }

  // Bước 48: xem trước danh sách học sinh của MỘT lớp (cùng mẫu, cột Lớp tuỳ chọn), quyền `academic:manage`.
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('classes/:classId/import/preview')
  @HttpCode(200)
  async previewForClass(
    @CurrentUser() user: AuthUser,
    @Param('classId') classId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.roster.previewForClass(user, classId, () => readLimitedBody(req, res, ROSTER_MAX_BYTES), req.ip);
  }

  // Bước 48: thêm một học sinh vào lớp, trả phiếu kích hoạt.
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('classes/:classId/students')
  addStudent(
    @CurrentUser() user: AuthUser,
    @Param('classId') classId: string,
    @Body(new ZodValidationPipe(addStudentSchema)) body: AddStudentInput,
    @Req() req: Request,
  ) {
    return this.roster.addStudent(user, classId, body, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('import/:previewId/confirm')
  @HttpCode(200)
  confirm(@CurrentUser() user: AuthUser, @Param('previewId') previewId: string, @Req() req: Request) {
    return this.roster.confirm(user, previewId, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('users/:userId/activation-code')
  @HttpCode(200)
  reissue(@CurrentUser() user: AuthUser, @Param('userId') userId: string, @Req() req: Request) {
    return this.roster.reissue(user, userId, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('classes/:classId/activation-codes')
  @HttpCode(200)
  issueForClass(@CurrentUser() user: AuthUser, @Param('classId') classId: string, @Req() req: Request) {
    return this.roster.issueForClass(user, classId, req.ip);
  }
}
