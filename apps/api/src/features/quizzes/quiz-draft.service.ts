import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { QUIZ_DRAFT_TEXT_MAX, QUIZ_DRAFTS_PER_HOUR, QUIZ_QUESTION_MAX, type QuizDraftResultDto } from '@pvh/shared';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AgentService } from '../agent/agent.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { libraryViewer, publishedWhere } from '../library/library-audience.js';
import { LibraryIndexService } from '../library/library-index.service.js';
import type { QuizDraftBody } from './dto/quizzes.dto.js';
import { parseDraftQuestions, quizDraftPrompt } from './quiz-draft-rules.js';
import { QuizzesService } from './quizzes.service.js';

const HOUR_SEC = 60 * 60;

// Bước 41 – giáo viên nhờ AI soạn NHÁP câu hỏi trắc nghiệm (chỉ trên trang soạn ở web, không qua Telegram).
// - Quyền như sửa câu hỏi (QuizzesService.editable: quiz:create trong phạm vi môn mình dạy, hoặc quiz:manage), chưa có lượt
//   làm; tài liệu nguồn phải là tài liệu người soạn được đọc (publishedWhere), đã lập chỉ mục.
// - Kết quả CHỈ trả về trình duyệt: không lưu, không công bố; giáo viên sửa/xoá từng câu rồi tự bấm Lưu (đường lưu cũ).
// - Mỗi giáo viên tối đa QUIZ_DRAFTS_PER_HOUR lần/giờ (mỗi lần gửi tới QUIZ_DRAFT_TEXT_MAX ký tự cho Claude), cộng hạn mức
//   và ngân sách Trợ lý AI của nhân sự (nguồn `quiz_draft`). Nhật ký chỉ số lượng, không nội dung.
@Injectable()
export class QuizDraftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly quizzes: QuizzesService,
    private readonly agent: AgentService,
    private readonly index: LibraryIndexService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditLogService,
  ) {}

  async draft(user: AuthUser, quizId: string, input: QuizDraftBody, ip?: string): Promise<QuizDraftResultDto> {
    const quiz = await this.quizzes.editable(user, quizId);
    if (quiz._count.attempts > 0) throw new ConflictException('Đã có học sinh làm bài nên không thêm câu hỏi được nữa. Hãy soạn bộ mới.');

    let sourceTitle: string | null = null;
    let text: string;
    if (input.libraryItemId) {
      const viewer = await libraryViewer(this.prisma, user);
      const item = await this.prisma.libraryItem.findFirst({
        where: { AND: [{ id: BigInt(input.libraryItemId) }, publishedWhere(viewer)] },
        select: { id: true, title: true, kind: true, indexStatus: true, indexPages: true },
      });
      if (!item) throw new NotFoundException('Không tìm thấy tài liệu thư viện');
      if (item.kind !== 'PDF' || item.indexStatus !== 'READY') {
        throw new BadRequestException('Tài liệu này chưa đọc được chữ (chưa lập chỉ mục, bản scan hoặc không phải PDF). Hãy dán đoạn văn thay thế.');
      }
      if (item.indexPages && input.pageFrom! > item.indexPages) throw new BadRequestException(`Tài liệu chỉ có ${item.indexPages} trang`);
      text = (await this.index.pagesText(item.id, input.pageFrom!, input.pageTo!, QUIZ_DRAFT_TEXT_MAX)).text;
      if (text.replace(/\[Trang \d+\]|\s/g, '').length < 50) throw new BadRequestException('Khoảng trang này gần như không có chữ');
      sourceTitle = item.title;
    } else {
      text = input.text!;
    }

    const { count } = await this.limits.increment('quiz-ai-draft', user.id, HOUR_SEC);
    if (count > QUIZ_DRAFTS_PER_HOUR) {
      throw new HttpException(`Mỗi giờ chỉ nhờ AI soạn nháp được ${QUIZ_DRAFTS_PER_HOUR} lần. Thầy cô thử lại sau ít phút.`, HttpStatus.TOO_MANY_REQUESTS);
    }

    const res = await this.agent.chat(
      { user, channel: 'web', source: 'quiz_draft' },
      `Soạn ${input.count} câu hỏi trắc nghiệm theo đúng yêu cầu, chỉ trả về mảng JSON.`,
      {
        tools: 'none',
        systemPrompt: quizDraftPrompt({ ...input, sourceTitle, text, subjectName: quiz.subject.name, gradeLevel: quiz.grade.level }),
      },
    );
    const parsed = parseDraftQuestions(res.reply ?? '', input.type, input.count);
    const questions = parsed.questions.map((q) => {
      if (!sourceTitle || !q.sourcePage) return q;
      const note = `(Nguồn: ${sourceTitle}, trang ${q.sourcePage})`;
      const explanation = q.explanation ? `${q.explanation} ${note}` : note;
      return { ...q, explanation: explanation.slice(0, QUIZ_QUESTION_MAX) };
    });
    await this.audit.record({
      userId: user.id,
      channel: 'web',
      action: 'quiz.ai_draft',
      targetType: 'quiz',
      targetId: quiz.id.toString(),
      params: {
        source: input.libraryItemId ? 'library' : 'text',
        libraryItemId: input.libraryItemId ?? null,
        pages: input.libraryItemId ? [input.pageFrom, input.pageTo] : null,
        chars: text.length,
        requested: input.count,
        returned: questions.length,
        dropped: parsed.dropped,
      },
      ok: true,
      ip,
    });
    return { questions, requested: input.count, dropped: parsed.dropped, sourceTitle };
  }
}
