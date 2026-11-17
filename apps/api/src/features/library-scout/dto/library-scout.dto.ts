import {
  CANDIDATE_STATUSES,
  CANDIDATE_TYPES,
  SCOUT_REQUEST_MAX_COUNT,
  LIBRARY_AUDIENCES,
  LIBRARY_DESCRIPTION_MAX,
  LIBRARY_SOURCE_KINDS,
  LIBRARY_STORE_LEVELS,
  LIBRARY_TITLE_MAX,
} from '@pvh/shared';
import { z } from 'zod';

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

// Nguồn được phép (thủ thư/BGH sửa). Tên miền kiểm lại bằng normalizeDomain ở service; trang danh mục phải https cùng tên miền.
export const sourceSchema = z.object({
  domain: z.string().trim().min(3, 'Chưa nhập tên miền').max(253),
  name: z.string().trim().min(2, 'Chưa nhập tên nguồn').max(120),
  kind: z.enum(LIBRARY_SOURCE_KINDS, { error: 'Chưa chọn loại nguồn' }),
  maxLevel: z.enum(LIBRARY_STORE_LEVELS, { error: 'Chưa chọn mức lưu' }),
  license: z.string().trim().min(5, 'Ghi rõ giấy phép hoặc điều khoản của nguồn (ít nhất 5 ký tự)').max(500),
  catalogUrls: z.array(z.string().trim().max(1000)).max(20).default([]),
  enabled: z.boolean().default(true),
  note: optionalText(500),
});
export type SourceInput = z.infer<typeof sourceSchema>;

export const candidatesQuerySchema = z.object({
  status: z.enum(CANDIDATE_STATUSES).default('PENDING'),
});
export type CandidatesQuery = z.infer<typeof candidatesQuerySchema>;

export const previewSchema = z.object({ part: z.enum(['file', 'cover', 'answer']) });
export type PreviewInput = z.infer<typeof previewSchema>;

// Duyệt: danh sách kiểm BẮT BUỘC (server kiểm) + thông tin người duyệt được sửa.
export const approveSchema = z.object({
  checks: z.object(
    {
      openedSource: z.literal(true, { error: 'Hãy mở trang nguồn gốc để đối chiếu trước khi duyệt' }),
      licenseOk: z.literal(true, { error: 'Hãy xác nhận giấy phép cho phép lưu theo mức đã chọn' }),
      ageOk: z.literal(true, { error: 'Hãy xác nhận nội dung phù hợp học sinh' }),
    },
    { error: 'Chưa đánh dấu đủ danh sách kiểm' },
  ),
  title: z.string().trim().min(1, 'Chưa nhập tên tài liệu').max(LIBRARY_TITLE_MAX),
  description: optionalText(LIBRARY_DESCRIPTION_MAX),
  author: optionalText(200),
  publisher: optionalText(200),
  publishYear: z.number().int().min(1800).max(2200).nullish(),
  categoryId: id,
  subjectId: id.nullish(),
  gradeLevel: z.number().int().min(10).max(12).nullish(),
  audience: z.enum(LIBRARY_AUDIENCES).default('ALL'),
  gradeLevels: z.array(z.number().int().min(10).max(12)).max(3).default([]),
  classIds: z.array(id).max(100).default([]),
  license: z.string().trim().min(5).max(500).optional(),
  allowDownload: z.boolean().default(false),
});
export type ApproveInput = z.infer<typeof approveSchema>;

export const rejectSchema = z.object({
  reason: z.string().trim().min(3, 'Cần ghi lý do từ chối (ít nhất 3 ký tự)').max(500),
});
export type RejectInput = z.infer<typeof rejectSchema>;

// Bước 45 – "Yêu cầu đề xuất thêm" (thủ thư/BGH). Ghi chú nhận thô ở đây (≤ 500 để còn báo lỗi tiếng Việt), service chuẩn hoá
// (normalizeScoutNote) rồi mới kiểm ≤ 150 ký tự, liên kết, ký tự lạ, tín hiệu chèn lệnh.
export const scoutRequestSchema = z
  .object({
    count: z.number({ error: 'Chọn số lượng đề xuất' }).int().min(1).max(SCOUT_REQUEST_MAX_COUNT, `Mỗi lần tối đa ${SCOUT_REQUEST_MAX_COUNT} đề xuất`),
    subjectId: id.nullish().transform((v) => v ?? null),
    gradeLevel: z.number().int().min(10).max(12).nullish().transform((v) => v ?? null),
    type: z.enum(CANDIDATE_TYPES).nullish().transform((v) => v ?? null),
    note: z.string().max(500, 'Ghi chú quá dài').nullish().transform((v) => v ?? null),
  })
  .strict();
export type ScoutRequestBody = z.infer<typeof scoutRequestSchema>;
