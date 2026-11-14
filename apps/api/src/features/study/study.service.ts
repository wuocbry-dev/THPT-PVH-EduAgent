import { ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  QUIZ_SUBMIT_GRACE_SEC,
  STUDY_HISTORY_TURNS,
  STUDY_QUIZ_LOCK_HOURS,
  type AssistReplyDto,
  type StudyStatusDto,
} from '@pvh/shared';
import { isStudentOnly } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AgentGuardService } from '../agent/agent-guard.service.js';
import { AgentService } from '../agent/agent.service.js';
import { normalizeReplyLinks, sanitizeHistory } from '../agent/assist-text.js';
import { libraryViewer } from '../library/library-audience.js';
import { LibraryIndexService } from '../library/library-index.service.js';
import type { StudyAskInput } from './dto/study.dto.js';
import { studyPrompt } from './study-prompt.js';
import { studyTools } from './study-tools.js';

const ONLY_STUDENTS = 'Trợ lý học tập chỉ dành cho học sinh; nhân sự dùng mục Trợ lý AI.';
const LEFT_TEXT = 'Em không còn trong danh sách học sinh đang học của trường nên không dùng được Trợ lý học tập.';
const quizLockText = (title: string) => `Em đang làm dở bài trắc nghiệm “${title}”. Nộp bài xong rồi hỏi tiếp nhé.`;

// Bước 41 – Trợ lý học tập ("Hỏi bài") cho học sinh.
// - Chỉ tài khoản học sinh (không kiêm vai trò nhân sự), đang học (bước 33), công tắc `agent.students_enabled`.
// - Agent chạy với tools 'none' + đúng MỘT tool search_my_library dựng từ tài khoản em (không bao giờ có tool của nhân sự).
// - Em đang có lượt trắc nghiệm chưa nộp và còn hạn (bài không giới hạn thời gian: STUDY_QUIZ_LOCK_HOURS giờ kể từ lúc bắt
//   đầu) thì tạm khoá: không giúp gian lận.
// - KHÔNG lưu nội dung câu hỏi/câu trả lời; lịch sử do trình duyệt gửi lên là dữ liệu không tin cậy. Nhật ký chỉ số liệu
//   (AgentGuardService.afterChat).
@Injectable()
export class StudyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agent: AgentService,
    private readonly guard: AgentGuardService,
    private readonly index: LibraryIndexService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async status(user: AuthUser, now = new Date()): Promise<StudyStatusDto> {
    if (!isStudentOnly(user)) throw new ForbiddenException(ONLY_STUDENTS);
    const [enabled, usage, left, quiz] = await Promise.all([
      this.guard.studentsEnabled(),
      this.guard.studentUsage(user.id, now),
      this.hasLeft(user),
      this.openAttempt(user, now),
    ]);
    const blocked = !enabled ? 'disabled' : left ? 'left' : quiz ? 'quiz' : usage.used >= usage.limit ? 'quota' : null;
    const message =
      blocked === 'disabled'
        ? 'Trợ lý học tập đang tắt.'
        : blocked === 'left'
          ? LEFT_TEXT
          : blocked === 'quiz'
            ? quizLockText(quiz!)
            : blocked === 'quota'
              ? `Em đã hỏi đủ ${usage.limit} câu của hôm nay. Mai em hỏi tiếp nhé.`
              : null;
    return { enabled, blocked, message, used: usage.used, limit: usage.limit };
  }

  async ask(user: AuthUser, input: StudyAskInput, now = new Date()): Promise<AssistReplyDto> {
    if (!isStudentOnly(user)) throw new ForbiddenException(ONLY_STUDENTS);
    if (await this.hasLeft(user)) throw new ForbiddenException(LEFT_TEXT);
    // Công tắc kiểm trước khoá trắc nghiệm để em không thấy lý do sai khi nhà trường đã tắt.
    if (!(await this.guard.studentsEnabled())) {
      await this.guard.recordBlocked('student', now);
      throw new HttpException('Trợ lý học tập đang tắt. Em hỏi thầy cô hoặc thử lại sau nhé.', HttpStatus.LOCKED);
    }
    const quiz = await this.openAttempt(user, now);
    if (quiz) {
      await this.guard.recordBlocked('student', now);
      throw new HttpException(quizLockText(quiz), HttpStatus.LOCKED);
    }
    const viewer = await libraryViewer(this.prisma, user);
    const history = sanitizeHistory(input.history, STUDY_HISTORY_TURNS);
    const res = await this.agent.chat({ user, channel: 'web', source: 'study' }, input.message, {
      tools: 'none',
      extraTools: studyTools(viewer, this.index),
      systemPrompt: studyPrompt(user.fullName, history, now),
    });
    return { reply: normalizeReplyLinks(res.reply ?? '', this.config.get('WEB_ORIGIN', { infer: true })) };
  }

  // Đã nghỉ học/chuyển trường/ra trường: bản ghi trong lớp gần nhất không còn STUDYING (bước 33). Chưa xếp lớp năm mới
  // (bản ghi gần nhất vẫn STUDYING) vẫn coi là đang học.
  private async hasLeft(user: AuthUser): Promise<boolean> {
    const last = await this.prisma.classEnrollment.findFirst({
      where: { studentId: BigInt(user.id) },
      orderBy: { schoolYear: { startDate: 'desc' } },
      select: { status: true },
    });
    return !!last && last.status !== 'STUDYING';
  }

  // Tên bài trắc nghiệm em đang làm dở (chưa nộp, còn hạn), hoặc null.
  private async openAttempt(user: AuthUser, now: Date): Promise<string | null> {
    const attempt = await this.prisma.quizAttempt.findFirst({
      where: {
        studentId: BigInt(user.id),
        submittedAt: null,
        OR: [
          { deadline: { gt: new Date(now.getTime() - QUIZ_SUBMIT_GRACE_SEC * 1000) } },
          { deadline: null, startedAt: { gt: new Date(now.getTime() - STUDY_QUIZ_LOCK_HOURS * 3600_000) } },
        ],
      },
      orderBy: { startedAt: 'desc' },
      select: { quiz: { select: { title: true } } },
    });
    return attempt?.quiz.title ?? null;
  }
}
