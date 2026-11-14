import {
  MEDIA_IMAGE_MIME_TYPES,
  QUIZ_AUDIENCES,
  QUIZ_DRAFT_LEVELS,
  QUIZ_DRAFT_MAX_PAGES,
  QUIZ_DRAFT_MAX_QUESTIONS,
  QUIZ_DRAFT_TEXT_MAX,
  QUIZ_DRAFT_TYPES,
  QUIZ_MAX_OPTIONS,
  QUIZ_MAX_QUESTIONS,
  QUIZ_MIN_OPTIONS,
  QUIZ_OPTION_MAX,
  QUIZ_QUESTION_MAX,
  QUIZ_STATUSES,
  QUIZ_TITLE_MAX,
} from '@pvh/shared';
import { z } from 'zod';

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');

export const quizSchema = z.object({
  title: z.string().trim().min(1, 'Chưa nhập tên bộ câu hỏi').max(QUIZ_TITLE_MAX),
  description: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => v || null),
  subjectId: id,
  gradeLevel: z.number().int().min(10).max(12),
  audience: z.enum(QUIZ_AUDIENCES).default('GRADE'),
  gradeLevels: z.array(z.number().int().min(10).max(12)).max(3).default([]),
  classIds: z.array(id).max(100).default([]),
  durationMinutes: z.number().int().min(1).max(300).nullish(),
  maxAttempts: z.number().int().min(1).max(100).nullish(),
  shuffleQuestions: z.boolean().default(false),
  shuffleOptions: z.boolean().default(false),
  showAnswers: z.boolean().default(true),
  libraryItemId: id.nullish(),
  // Bước 37: giờ mở/đóng (ISO có múi giờ), tuỳ chọn.
  opensAt: z.iso.datetime({ offset: true, error: 'Giờ mở không hợp lệ' }).nullish(),
  closesAt: z.iso.datetime({ offset: true, error: 'Giờ đóng không hợp lệ' }).nullish(),
}).refine((v) => !v.opensAt || !v.closesAt || new Date(v.closesAt) > new Date(v.opensAt), {
  message: 'Giờ đóng phải sau giờ mở',
  path: ['closesAt'],
});
export type QuizInput = z.infer<typeof quizSchema>;

export const questionSchema = z.object({
  content: z.string().trim().min(1, 'Câu hỏi chưa có nội dung').max(QUIZ_QUESTION_MAX),
  explanation: z
    .string()
    .trim()
    .max(QUIZ_QUESTION_MAX)
    .nullish()
    .transform((v) => v || null),
  options: z
    .array(z.object({ content: z.string().trim().min(1, 'Có đáp án để trống').max(QUIZ_OPTION_MAX), correct: z.boolean() }))
    .min(QUIZ_MIN_OPTIONS, `Mỗi câu cần ít nhất ${QUIZ_MIN_OPTIONS} đáp án`)
    .max(QUIZ_MAX_OPTIONS, `Mỗi câu tối đa ${QUIZ_MAX_OPTIONS} đáp án`)
    .refine((o) => o.some((x) => x.correct), 'Mỗi câu phải có ít nhất một đáp án đúng'),
});

export const questionsSchema = z.object({
  questions: z.array(questionSchema).max(QUIZ_MAX_QUESTIONS, `Tối đa ${QUIZ_MAX_QUESTIONS} câu`),
});
export type QuestionsInput = z.infer<typeof questionsSchema>;

export const statusSchema = z.object({ status: z.enum(QUIZ_STATUSES) });
export type StatusInput = z.infer<typeof statusSchema>;

export const manageQuerySchema = z.object({
  scope: z.enum(['mine', 'all']).default('mine'),
  status: z.enum(QUIZ_STATUSES).optional(),
});
export type ManageQuery = z.infer<typeof manageQuerySchema>;

export const availableQuerySchema = z.object({ libraryItemId: id.optional() });
export type AvailableQuery = z.infer<typeof availableQuerySchema>;

export const answerSchema = z.object({
  questionId: id,
  optionIds: z.array(id).max(QUIZ_MAX_OPTIONS),
});
export type AnswerInput = z.infer<typeof answerSchema>;

export const submitSchema = z.object({ answers: z.array(answerSchema).max(QUIZ_MAX_QUESTIONS).default([]) });
export type SubmitInput = z.infer<typeof submitSchema>;

export const imagePresignSchema = z.object({
  mimeType: z.enum(MEDIA_IMAGE_MIME_TYPES, { error: 'Ảnh phải là JPEG, PNG, WebP hoặc GIF' }),
  size: z.number().int().positive(),
});
export type ImagePresignInput = z.infer<typeof imagePresignSchema>;

// Bước 41: nhờ AI soạn nháp câu hỏi – từ một khoảng trang của tài liệu thư viện HOẶC từ đoạn văn dán vào.
export const quizDraftSchema = z
  .object({
    libraryItemId: id.optional(),
    pageFrom: z.number().int().min(1).max(10_000).optional(),
    pageTo: z.number().int().min(1).max(10_000).optional(),
    text: z.string().trim().max(QUIZ_DRAFT_TEXT_MAX, `Đoạn văn tối đa ${QUIZ_DRAFT_TEXT_MAX.toLocaleString('vi-VN')} ký tự`).optional(),
    count: z.number().int().min(1).max(QUIZ_DRAFT_MAX_QUESTIONS, `Tối đa ${QUIZ_DRAFT_MAX_QUESTIONS} câu mỗi lần`),
    level: z.enum(QUIZ_DRAFT_LEVELS),
    type: z.enum(QUIZ_DRAFT_TYPES),
  })
  .refine((v) => !!v.libraryItemId !== !!v.text, { message: 'Chọn một tài liệu thư viện hoặc dán đoạn văn (chỉ một trong hai)', path: ['text'] })
  .refine((v) => !v.text || v.text.length >= 50, { message: 'Đoạn văn quá ngắn để soạn câu hỏi (ít nhất 50 ký tự)', path: ['text'] })
  .refine((v) => !v.libraryItemId || (v.pageFrom !== undefined && v.pageTo !== undefined && v.pageTo >= v.pageFrom), {
    message: 'Chọn khoảng trang (từ trang ≤ đến trang)',
    path: ['pageTo'],
  })
  .refine((v) => !v.libraryItemId || v.pageTo! - v.pageFrom! < QUIZ_DRAFT_MAX_PAGES, {
    message: `Mỗi lần tối đa ${QUIZ_DRAFT_MAX_PAGES} trang`,
    path: ['pageTo'],
  });
export type QuizDraftBody = z.infer<typeof quizDraftSchema>;
