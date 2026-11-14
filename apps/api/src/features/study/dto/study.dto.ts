import { PUBLIC_QUESTION_MAX, STUDY_QUESTION_MAX } from '@pvh/shared';
import { z } from 'zod';

// Lịch sử do trình duyệt gửi lên: nhận mảng bất kỳ (tối đa 40 phần tử) rồi lọc từng lượt ở service (sanitizeHistory) – lượt
// sai cấu trúc bị bỏ chứ không làm hỏng cả câu hỏi.
const history = z.array(z.unknown()).max(40).optional();

export const studyAskSchema = z.object({
  message: z.string().trim().min(1, 'Em chưa nhập câu hỏi').max(STUDY_QUESTION_MAX, `Câu hỏi tối đa ${STUDY_QUESTION_MAX} ký tự`),
  history,
});
export type StudyAskInput = z.infer<typeof studyAskSchema>;

export const publicAskSchema = z.object({
  message: z.string().trim().min(1, 'Bạn chưa nhập câu hỏi').max(PUBLIC_QUESTION_MAX, `Câu hỏi tối đa ${PUBLIC_QUESTION_MAX} ký tự`),
  history,
});
export type PublicAskInput = z.infer<typeof publicAskSchema>;
