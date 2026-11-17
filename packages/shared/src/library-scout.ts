// Bước 44 – Trợ lý tìm tài liệu cho Thư viện số ("scout"): tự tìm sách, đề thi, học liệu ở các nguồn được phép, đề xuất cho
// thủ thư/BGH duyệt. Chưa duyệt thì không bao giờ hiện; tài liệu có vấn đề tự ẩn (không xoá).

import type { LibraryAudience } from './library.js';
import type { SourceHealthDto } from './library-scout-request.js';

// Loại nguồn và mức lưu tối đa được phép (FILE = lưu tệp vào kho riêng tư của trường, LINK = chỉ liên kết tới trang gốc).
export const LIBRARY_SOURCE_KINDS = ['GOVERNMENT', 'OPEN_LICENSE', 'PUBLIC_DOMAIN'] as const;
export type LibrarySourceKind = (typeof LIBRARY_SOURCE_KINDS)[number];
export const LIBRARY_SOURCE_KIND_NAMES: Record<LibrarySourceKind, string> = {
  GOVERNMENT: 'Trang cơ quan nhà nước',
  OPEN_LICENSE: 'Học liệu giấy phép mở',
  PUBLIC_DOMAIN: 'Tác phẩm hết thời hạn bảo hộ',
};

export const LIBRARY_STORE_LEVELS = ['FILE', 'LINK'] as const;
export type LibraryStoreLevel = (typeof LIBRARY_STORE_LEVELS)[number];
export const LIBRARY_STORE_LEVEL_NAMES: Record<LibraryStoreLevel, string> = {
  FILE: 'Lưu tệp',
  LINK: 'Chỉ liên kết ngoài',
};

// Luôn hiện ở trang Nguồn tài liệu và màn hình duyệt.
export const LIBRARY_SOURCE_NOTE =
  'Danh sách nguồn mẫu chỉ để bắt đầu. Nhà trường chịu trách nhiệm đối chiếu giấy phép của từng nguồn (điều khoản sử dụng, giấy phép mở, thời hạn bảo hộ) trước khi bật, và chọn đúng mức lưu: chỉ lưu tệp khi nguồn cho phép sao chép.';

// Ba mức bản quyền (prompt của scout và lời nhắc cho người duyệt).
export const LIBRARY_COPYRIGHT_RULES = {
  file: 'Lưu tệp: đề thi chính thức và đáp án chính thức của Bộ/Sở, đề minh hoạ công khai, văn bản chỉ đạo, học liệu giấy phép mở, tác phẩm hết thời hạn bảo hộ.',
  link: 'Chỉ liên kết: sách giáo khoa điện tử trên trang chính thức, sách tham khảo đang bán, đề của trường khác.',
  never: 'Không bao giờ lấy: bản scan sách đang bán, thư mục chia sẻ lậu, trang chép lại tài liệu của người khác, đề "có lời giải" không rõ nguồn.',
} as const;

export const CANDIDATE_TYPES = ['EXAM', 'READING', 'LEARNING', 'GUIDANCE'] as const;
export type CandidateType = (typeof CANDIDATE_TYPES)[number];
export const CANDIDATE_TYPE_NAMES: Record<CandidateType, string> = {
  EXAM: 'Đề thi',
  READING: 'Sách đọc thêm',
  LEARNING: 'Học liệu',
  GUIDANCE: 'Văn bản chỉ đạo',
};

export const CANDIDATE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'DISCARDED'] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];
export const CANDIDATE_STATUS_NAMES: Record<CandidateStatus, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Bị từ chối',
  EXPIRED: 'Hết hạn (quá 14 ngày)',
  DISCARDED: 'Bị bỏ (sai trích dẫn)',
};

// Đáp án đề thi: chỉ OFFICIAL khi có tệp đáp án tải được từ cùng nguồn chính thức (máy chủ kiểm, không tin AI).
export const ANSWER_KEY_KINDS = ['OFFICIAL', 'NONE'] as const;
export type AnswerKeyKind = (typeof ANSWER_KEY_KINDS)[number];
export const ANSWER_KEY_NONE_TEXT = 'Chưa có đáp án chính thức';

export const LIBRARY_SCOUT_DAILY_DEFAULT = 5;
// Trần cứng (env LIBRARY_SCOUT_MAX_PER_DAY không được vượt).
export const LIBRARY_SCOUT_HARD_MAX = 10;
export const CANDIDATE_EXPIRE_DAYS = 14;
// Mỗi ý mô tả kèm trang + một câu trích nguyên văn ≤ 200 ký tự; còn dưới 2 ý đúng thì bỏ đề xuất.
export const CITATION_QUOTE_MAX = 200;
export const CITATION_MIN_VALID = 2;
export const CANDIDATE_POINTS_MAX = 8;

// Báo tài liệu có vấn đề (mọi tài liệu, mọi người đọc được).
export const LIBRARY_REPORT_REASONS = ['WRONG_CONTENT', 'NOT_AGE_APPROPRIATE', 'BROKEN_LINK', 'COPYRIGHT', 'OTHER'] as const;
export type LibraryReportReason = (typeof LIBRARY_REPORT_REASONS)[number];
export const LIBRARY_REPORT_REASON_NAMES: Record<LibraryReportReason, string> = {
  WRONG_CONTENT: 'Sai nội dung',
  NOT_AGE_APPROPRIATE: 'Không phù hợp lứa tuổi',
  BROKEN_LINK: 'Liên kết hỏng, không mở được',
  COPYRIGHT: 'Vi phạm bản quyền',
  OTHER: 'Khác',
};
export const LIBRARY_REPORT_NOTE_MAX = 300;
export const LIBRARY_REPORTS_PER_HOUR = 10;
export const LIBRARY_REPORT_HIDE_DEFAULT = 3;

// Lý do tự ẩn (tài liệu chuyển ARCHIVED, không xoá tệp hay bản ghi; người duyệt khôi phục hoặc xoá tay).
export const LIBRARY_HIDDEN_REASONS = ['DEAD_LINK', 'SOURCE_CHANGED', 'SUPERSEDED', 'REPORTS'] as const;
export type LibraryHiddenReason = (typeof LIBRARY_HIDDEN_REASONS)[number];
export const LIBRARY_HIDDEN_REASON_NAMES: Record<LibraryHiddenReason, string> = {
  DEAD_LINK: 'Liên kết nguồn không còn (404/410 hai lần)',
  SOURCE_CHANGED: 'Tệp ở nguồn đã bị thay',
  SUPERSEDED: 'Văn bản đã hết hiệu lực hoặc được thay thế',
  REPORTS: 'Nhiều người báo có vấn đề',
};

export const LIBRARY_ORIGINS = ['MANUAL', 'AI_SCOUT'] as const;
export type LibraryOrigin = (typeof LIBRARY_ORIGINS)[number];
// Dòng nguồn trên trang tài liệu do trợ lý tìm (không hiện tên người duyệt).
export const scoutAttribution = (sourceName: string) => `Nguồn: ${sourceName} · Trợ lý thư viện tìm, nhà trường đã duyệt`;
export const LEAVE_SITE_TEXT = 'Bạn sắp rời trang của trường để mở trang gốc của tài liệu.';

export interface LibrarySourceDto {
  id: string;
  domain: string;
  name: string;
  kind: LibrarySourceKind;
  maxLevel: LibraryStoreLevel;
  license: string;
  // Trang danh mục để scout đọc khi không có tìm kiếm web (mỗi dòng một URL https thuộc tên miền này).
  catalogUrls: string[];
  enabled: boolean;
  note: string | null;
  candidates: number;
  // Bước 45: sức khoẻ nguồn (ghi cuối mỗi lượt tìm) + số đề xuất, tỉ lệ duyệt 30 ngày.
  health: SourceHealthDto;
  updatedAt: string;
}

export interface CandidatePointDto {
  text: string;
  page: number | null;
  quote: string;
}

export interface LibraryCandidateDto {
  id: string;
  status: CandidateStatus;
  level: LibraryStoreLevel;
  sourceUrl: string;
  pageUrl: string;
  sourceName: string;
  sourceDomain: string;
  fetchedAt: string;
  title: string;
  author: string | null;
  publisher: string | null;
  publishYear: number | null;
  type: CandidateType;
  subjectId: string | null;
  subjectName: string | null;
  gradeLevel: number | null;
  audience: LibraryAudience;
  gradeLevels: number[];
  license: string;
  points: CandidatePointDto[];
  ageScore: number;
  ageReason: string;
  examName: string | null;
  examYear: number | null;
  answerKey: AnswerKeyKind;
  hasFile: boolean;
  fileSize: number | null;
  pages: number | null;
  scanned: boolean;
  hasCover: boolean;
  hasAnswerFile: boolean;
  rejectReason: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  // Tài liệu tạo ra khi duyệt (rỗng nếu chưa duyệt hoặc tài liệu đã bị xoá): mở form sửa từ tab "Đã duyệt".
  libraryItemId: string | null;
  libraryItemSlug: string | null;
  droppedPoints: number;
  // Bước 45: đề xuất của lượt bấm tay – "Theo yêu cầu của <họ tên>: <ghi chú>" (chữ thường, chỉ người duyệt thấy).
  request: { byName: string | null; note: string | null } | null;
  createdAt: string;
}

export interface LibraryCandidateListDto {
  items: LibraryCandidateDto[];
  counts: Record<CandidateStatus, number>;
  scoutEnabled: boolean;
}

// URL ký sẵn 5 phút để người duyệt xem trước (tệp, đáp án, ảnh bìa dự kiến). Không ghi vào log hay audit.
export interface CandidatePreviewDto {
  url: string;
  expiresAt: string;
  mimeType: string;
}

export interface LibraryScoutStatsDto {
  runs: number;
  costUsd: number;
  limitUsd: number;
  byStatus: Record<CandidateStatus, number>;
  approvalRate: number | null;
  discardedCitations: number;
  // Bước 46 (từ library_scout_runs trong khoảng): chi phí trung bình mỗi lượt đã chạy, chi phí mỗi đề xuất được duyệt,
  // tỉ lệ lượt dừng vì hết ngân sách. null khi chưa có dữ liệu.
  avgRunCostUsd: number | null;
  costPerApprovedUsd: number | null;
  budgetStopRate: number | null;
}
