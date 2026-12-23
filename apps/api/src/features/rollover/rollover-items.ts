import { createHash } from 'node:crypto';
import type { RolloverSummaryDto } from '@pvh/shared';

// Bản ghi do một lần chuyển năm học tạo ra (bảng rollover_items: loại + mã), dùng để đếm số lượng, hoàn tác và biết "chưa có dữ
// liệu mới". Hàm thuần, có unit test trong rollover-rules.spec.ts.
//   - PROMOTED/REPEATED/PLACED: bản ghi xếp lớp ở năm mới (PLACED: xếp sau); GRADUATED/PLACED_GRADUATED: bản ghi xếp lớp năm cũ;
//   - PENDING/LEFT/REASSIGNED: học sinh chờ xếp lớp, đã nghỉ trước khi chuyển, xếp khác lớp gợi ý;
//   - LOCKED_ACTIVE/LOCKED_PENDING: tài khoản bị khoá sau khi ra trường, theo trạng thái trước khi khoá;
//   - *_CHECKSUM, GRADE_QUOTA, CLASS_QUOTA: mã băm nội dung (định mức không có mã riêng) để phát hiện sửa tay.
export type RolloverItemType =
  | 'CLASS'
  | 'CLASS_CHECKSUM'
  | 'ASSIGNMENT'
  | 'ASSIGNMENT_CHECKSUM'
  | 'GRADE_QUOTA'
  | 'CLASS_QUOTA'
  | 'PROMOTED'
  | 'REPEATED'
  | 'PLACED'
  | 'GRADUATED'
  | 'PLACED_GRADUATED'
  | 'PENDING'
  | 'LEFT'
  | 'REASSIGNED'
  | 'LOCKED_ACTIVE'
  | 'LOCKED_PENDING';

export interface RolloverItem {
  itemType: string;
  itemId: bigint;
}

// Nội dung năm mới: lớp, học sinh, định mức, phân công.
export interface YearContent {
  classes: { id: string; name: string; homeroomTeacherId: string | null; subjectCombo: string | null; sessions: string }[];
  enrollmentIds: string[];
  gradeQuotas: { id: string; periodsPerWeek: number }[]; // id: "khối:môn"
  classQuotas: { id: string; periodsPerWeek: number }[]; // id: "lớp:môn"
  assignments: { id: string; teacherId: string; periodsPerWeek: number; semesterId: string | null }[];
}

export const items = (itemType: RolloverItemType, ids: (string | bigint)[]): RolloverItem[] => ids.map((id) => ({ itemType, itemId: BigInt(id) }));
export const idsOf = (list: RolloverItem[], ...types: RolloverItemType[]): bigint[] => list.filter((i) => (types as string[]).includes(i.itemType)).map((i) => i.itemId);

// Mã băm 63 bit của các dòng, không phụ thuộc thứ tự dòng hay thứ tự khoá.
function checksum(rows: object[]): bigint {
  const lines = rows.map((r) => JSON.stringify(Object.entries(r).sort(([a], [b]) => a.localeCompare(b)))).sort((a, b) => a.localeCompare(b));
  return BigInt(`0x${createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16)}`) >> 1n;
}

// Các dòng ghi lại lớp, phân công, định mức của năm mới (học sinh ghi riêng theo nhóm).
export function contentItems(c: Omit<YearContent, 'enrollmentIds'>): RolloverItem[] {
  return [
    ...items('CLASS', c.classes.map((x) => x.id)),
    ...items('CLASS_CHECKSUM', [checksum(c.classes)]),
    ...items('ASSIGNMENT', c.assignments.map((x) => x.id)),
    ...items('ASSIGNMENT_CHECKSUM', [checksum(c.assignments)]),
    ...items('GRADE_QUOTA', c.gradeQuotas.map((q) => checksum([q]))),
    ...items('CLASS_QUOTA', c.classQuotas.map((q) => checksum([q]))),
  ];
}

export function sameItems(a: RolloverItem[], b: RolloverItem[], ...types: RolloverItemType[]): boolean {
  return types.every((t) => {
    const left = new Set(idsOf(a, t));
    const right = idsOf(b, t);
    return left.size === right.length && right.every((id) => left.has(id));
  });
}

export function summaryOf(list: RolloverItem[]): RolloverSummaryDto {
  const n = (t: RolloverItemType) => idsOf(list, t).length;
  return {
    promote: n('PROMOTED'),
    repeat: n('REPEATED'),
    pending: n('PENDING'),
    graduate: n('GRADUATED'),
    left: n('LEFT'),
    reassigned: n('REASSIGNED'),
    classes: n('CLASS'),
    gradeQuotas: n('GRADE_QUOTA'),
    overrides: n('CLASS_QUOTA'),
    assignments: n('ASSIGNMENT'),
  };
}
