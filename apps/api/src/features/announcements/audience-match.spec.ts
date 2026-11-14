import type { AudienceTargetsDto } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import { classKey, matchAudience } from './audience-match.js';

const cls = (id: string, name: string) => ({ id, name, gradeLevel: Number(name.slice(0, 2)), homeroom: false });
const MANAGER: AudienceTargetsDto = {
  manageAll: true,
  grades: [10, 11, 12],
  classes: [cls('1', '10A1'), cls('2', '10A2'), cls('3', '11A1'), cls('4', '12C1')],
};
const TEACHER: AudienceTargetsDto = { manageAll: false, grades: [], classes: [cls('1', '10A1'), cls('3', '11A1')] };

describe('matchAudience', () => {
  it('nhận tên lớp không phân biệt hoa thường, dấu cách, chữ "lớp"', () => {
    for (const q of ['10A1', '10a1', 'lớp 10 A1', 'Lop 10-a1']) {
      expect(matchAudience(q, MANAGER)).toEqual({
        status: 'ok',
        target: { audience: 'CLASS', gradeLevel: null, classId: '1', label: 'lớp 10A1' },
      });
    }
    expect(classKey('Lớp 10 A1')).toBe('10a1');
  });

  it('khối, toàn trường, giáo viên chỉ cho người quản lý', () => {
    expect(matchAudience('khối 11', MANAGER)).toMatchObject({ status: 'ok', target: { audience: 'GRADE', gradeLevel: 11 } });
    expect(matchAudience('toàn trường', MANAGER)).toMatchObject({ status: 'ok', target: { audience: 'SCHOOL' } });
    expect(matchAudience('giáo viên', MANAGER)).toMatchObject({ status: 'ok', target: { audience: 'TEACHERS' } });
    for (const q of ['khối 11', 'toàn trường', 'giáo viên']) {
      expect(matchAudience(q, TEACHER)).toMatchObject({ status: 'not_found', reason: expect.stringMatching(/lớp mình dạy/) });
    }
  });

  it('không chắc thì không đoán: tên lớp dở dang khớp nhiều lớp là ambiguous', () => {
    const r = matchAudience('10A', MANAGER);
    expect(r).toMatchObject({ status: 'ambiguous' });
    expect(r.status === 'ambiguous' && r.options.map((o) => o.classId)).toEqual(['1', '2']);
    expect(matchAudience('12C', MANAGER)).toMatchObject({ status: 'ambiguous' });
  });

  it('lớp không có, hoặc ngoài phạm vi giáo viên: not_found kèm lý do', () => {
    expect(matchAudience('10A9', MANAGER)).toMatchObject({ status: 'not_found', reason: expect.stringMatching(/Không có lớp/) });
    expect(matchAudience('10A2', TEACHER, true)).toMatchObject({ status: 'not_found', reason: expect.stringMatching(/không thuộc các lớp bạn dạy/) });
    expect(matchAudience('', TEACHER)).toMatchObject({ status: 'not_found' });
  });
});
