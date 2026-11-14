import { normalizeSearch, type Audience, type AudienceTargetsDto } from '@pvh/shared';

// Bước 39 – đoán đối tượng thông báo từ chữ người dùng gõ ("lớp 10a1", "khối 11", "toàn trường", "giáo viên"), chỉ trong
// phạm vi người đó được gửi (audienceTargets). Không chắc thì KHÔNG đoán: trả ambiguous (nhiều lựa chọn) hoặc not_found
// để Trợ lý AI hỏi lại người dùng.

export interface AudienceOption {
  audience: Audience;
  gradeLevel: number | null;
  classId: string | null;
  label: string;
}

export type AudienceMatch =
  | { status: 'ok'; target: AudienceOption }
  | { status: 'ambiguous'; options: AudienceOption[]; reason: string }
  | { status: 'not_found'; reason: string; suggestions: AudienceOption[] };

const MAX_OPTIONS = 8;

// "10 A1", "10-a1", "lớp 10A1" → "10a1".
export const classKey = (text: string) => normalizeSearch(text).replace(/^lop\s*/, '').replace(/[\s._-]+/g, '');

const classOption = (c: AudienceTargetsDto['classes'][number]): AudienceOption => ({
  audience: 'CLASS',
  gradeLevel: null,
  classId: c.id,
  label: `lớp ${c.name}`,
});

// `existsElsewhere`: lớp có trong trường nhưng ngoài phạm vi người gửi (để báo đúng lý do).
export function matchAudience(query: string, targets: AudienceTargetsDto, existsElsewhere = false): AudienceMatch {
  const q = normalizeSearch(query);
  const suggestions = targets.classes.slice(0, MAX_OPTIONS).map(classOption);
  if (!q) return { status: 'not_found', reason: 'Chưa nêu đối tượng nhận thông báo', suggestions };

  const managerOnly = (target: AudienceOption): AudienceMatch =>
    targets.manageAll
      ? { status: 'ok', target }
      : { status: 'not_found', reason: 'Giáo viên chỉ gửi được thông báo cho lớp mình dạy hoặc chủ nhiệm', suggestions };

  if (/^(toan|ca) truong$|^toan the|^tat ca$/.test(q)) return managerOnly({ audience: 'SCHOOL', gradeLevel: null, classId: null, label: 'toàn trường' });
  if (/^(giao vien|thay co|nhan su|can bo|cbgv|gv)( toan truong)?$/.test(q)) {
    return managerOnly({ audience: 'TEACHERS', gradeLevel: null, classId: null, label: 'giáo viên, nhân sự' });
  }
  const grade = /^(khoi|k)\s*(1[0-2])$/.exec(q);
  if (grade) {
    const level = Number(grade[2]);
    return managerOnly({ audience: 'GRADE', gradeLevel: level, classId: null, label: `khối ${level}` });
  }

  const key = classKey(query);
  const exact = targets.classes.filter((c) => classKey(c.name) === key);
  if (exact.length === 1) return { status: 'ok', target: classOption(exact[0]) };
  if (exact.length > 1) {
    return { status: 'ambiguous', options: exact.map(classOption), reason: 'Có nhiều lớp trùng tên' };
  }
  const partial = key ? targets.classes.filter((c) => classKey(c.name).startsWith(key)) : [];
  if (partial.length === 1 && /\d[a-z]/.test(key)) return { status: 'ambiguous', options: partial.map(classOption), reason: `Chưa rõ có phải ${classOption(partial[0]).label} không` };
  if (partial.length > 0) {
    return { status: 'ambiguous', options: partial.slice(0, MAX_OPTIONS).map(classOption), reason: `"${query.trim()}" khớp với ${partial.length} lớp` };
  }
  return {
    status: 'not_found',
    reason: existsElsewhere
      ? 'Lớp này không thuộc các lớp bạn dạy hoặc chủ nhiệm nên không gửi được'
      : `Không có lớp/đối tượng "${query.trim()}" trong năm học hiện hành`,
    suggestions,
  };
}
