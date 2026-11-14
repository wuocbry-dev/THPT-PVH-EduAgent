import { tool } from '@anthropic-ai/claude-agent-sdk';
import { Injectable } from '@nestjs/common';
import { ABSENCE_SESSIONS } from '@pvh/shared';
import { z } from 'zod';
import { jsonResult, type AgentContext, type AgentToolProvider } from '../agent/agent-tool.js';
import { TimetableSubstitutionsService } from './timetable-substitutions.service.js';
import { TimetableSuggestService } from './timetable-suggest.service.js';
import { TimetableViewService } from './timetable-view.service.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CANDIDATES_FOR_AGENT = 5;
const GAPS_FOR_AGENT = 20;

// Tool chỉ đọc: tra cứu thời khoá biểu ĐÃ CÔNG BỐ (kèm dạy thay theo ngày). Service tự kiểm tra phạm vi quyền của người hỏi
// (giáo viên: lịch của mình và các lớp mình dạy; học sinh: lớp mình; BGH (timetable:read): tất cả). Không có tool sửa lịch.
// Bước 40: tìm người dạy thay và giải thích lần gợi ý xếp lịch (chỉ BGH, chỉ đọc). Ghi dạy thay đi qua kế hoạch xác nhận
// (propose_plan: record_absence, create_substitution); agent KHÔNG tự chạy gợi ý xếp lịch hay công bố thời khoá biểu.
@Injectable()
export class TimetableAgentTools implements AgentToolProvider {
  constructor(
    private readonly views: TimetableViewService,
    private readonly subs: TimetableSubstitutionsService,
    private readonly suggest: TimetableSuggestService,
  ) {}

  buildTools({ user }: AgentContext) {
    return [
      tool(
        'get_timetable',
        'Tra cứu thời khoá biểu đã công bố của một giáo viên hoặc một lớp trong một ngày (mặc định hôm nay), có cả tiết dạy thay của ngày đó (trường substitution). Truyền teacherName HOẶC className; không truyền gì thì tra lịch của chính người hỏi (vd. "tuần này tôi có tiết dạy thay nào?" – tra từng ngày). Chỉ trả dữ liệu trong phạm vi quyền của người hỏi.',
        {
          teacherName: z.string().max(120).optional().describe('Họ tên (hoặc một phần) của giáo viên'),
          className: z.string().max(20).optional().describe('Tên lớp, ví dụ 10A1'),
          date: date.optional().describe('Ngày cần tra, dạng YYYY-MM-DD; bỏ trống là hôm nay'),
        },
        async (args) => jsonResult(await this.views.lookup(user, args)),
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'find_substitutes',
        'Chỉ BGH. Liệt kê các tiết của một giáo viên nghỉ trong khoảng ngày (đúng buổi nghỉ) và, với TỪNG tiết, giáo viên rảnh tiết đó: ưu tiên cùng môn, rồi cùng tổ, kèm số tiết dạy thay tháng này để chia đều (monthCount). Không bao giờ có người đang nghỉ hay đang bận. Chỉ có tên và tổ. Dùng teacherId từ list_assignees. Sau đó đề xuất propose_plan: bước record_absence rồi các bước create_substitution (chia đều, mỗi người không quá vài tiết) và có thể send_announcement.',
        {
          teacherId: z.string().regex(/^\d{1,18}$/).describe('id giáo viên nghỉ (list_assignees)'),
          fromDate: date.describe('Từ ngày, YYYY-MM-DD'),
          toDate: date.describe('Đến ngày, YYYY-MM-DD'),
          session: z.enum(ABSENCE_SESSIONS).default('FULL_DAY').describe('FULL_DAY cả ngày, MORNING buổi sáng, AFTERNOON buổi chiều'),
        },
        async ({ teacherId, fromDate, toDate, session }) => {
          const lessons = await this.subs.absentLessons(user, { teacherId, from: fromDate, to: toDate, session }, [
            { teacherId, fromDate, toDate, session },
          ]);
          return jsonResult({
            lessons: lessons.map((l) => ({
              date: l.date,
              period: l.period,
              classId: l.classId,
              className: l.className,
              subject: l.subjectName,
              alreadyArranged: l.existing ? (l.existing.substituteTeacherName ?? 'tiết trống') : null,
              candidates: l.candidates.slice(0, CANDIDATES_FOR_AGENT).map((c) => ({
                teacherId: c.teacherId,
                name: c.teacherName,
                department: c.departmentName,
                sameSubject: c.sameSubject,
                sameDepartment: c.sameDepartment,
                monthCount: c.monthCount,
                declaredBusy: c.declaredBusy,
              })),
            })),
            note: 'Không còn người rảnh cho tiết nào thì có thể để tiết trống (substituteTeacherId: null, lớp tự học, hệ thống báo học sinh).',
          });
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'explain_timetable_gaps',
        'Chỉ BGH. Đọc kết quả lần gợi ý xếp thời khoá biểu gần nhất (số tiết đã/chưa xếp, lý do từng phân công chưa đủ tiết, điểm phạt mềm) để giải thích bằng lời và gợi ý nới ràng buộc nào (bỏ khoá bớt ô, giảm trọng số, sửa tiết bận đã khai, thêm phòng…). Không chạy hay công bố thời khoá biểu.',
        { semesterId: z.string().regex(/^\d{1,18}$/).optional().describe('Bỏ trống = lần gợi ý mới nhất') },
        async ({ semesterId }) => {
          const s = await this.suggest.latest(user, semesterId);
          if (!s) return jsonResult({ found: false, note: 'Chưa có lần gợi ý xếp lịch nào.' });
          return jsonResult({
            found: true,
            name: s.name,
            semester: s.semesterName,
            status: s.status,
            error: s.error,
            totalPeriods: s.totalPeriods,
            placedPeriods: s.placedPeriods,
            lockedPeriods: s.lockedPeriods,
            unplaced: s.unplaced.slice(0, GAPS_FOR_AGENT),
            unplacedCount: s.unplaced.length,
            penaltyParts: s.penaltyParts,
            weights: s.weights,
            warnings: s.warnings.slice(0, 10),
          });
        },
        { annotations: { readOnlyHint: true } },
      ),
    ];
  }
}
