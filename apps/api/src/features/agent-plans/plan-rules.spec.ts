import { describe, expect, it } from 'vitest';
import {
  compactPlan,
  findRefs,
  planSelection,
  planStatus,
  planSummary,
  postRef,
  previewRefs,
  refProblem,
  substitute,
  vnDateTime,
} from './plan-rules.js';
import { planStepSchema, textToHtml } from './plan-steps.js';

const EVENT = { kind: 'create_event' as const, title: 'Họp phụ huynh khối 10', startAt: '2026-11-20T18:00:00+07:00', endAt: '2026-11-20T20:00:00+07:00' };
const NOTICE = {
  kind: 'send_announcement' as const,
  title: 'Mời họp phụ huynh',
  content: 'Kính mời phụ huynh dự {{buoc1.tieu_de}} lúc {{buoc1.thoi_gian}}. Xem: {{buoc1.lien_ket}}',
  audience: 'GRADE' as const,
  gradeLevel: 10,
};
const TASK = {
  kind: 'create_task' as const,
  title: 'Chuẩn bị phòng cho {{buoc1.tieu_de}}',
  groups: ['HOMEROOM' as const],
  dueAt: '2026-11-19T17:00:00+07:00',
};

describe('tham chiếu {{buocN.truong}}', () => {
  it('tìm tham chiếu trong mọi chuỗi lồng nhau', () => {
    expect(findRefs({ a: 'x {{buoc1.tieu_de}}', b: ['{{ buoc2.han }}'], c: 3 })).toEqual([
      { step: 1, field: 'tieu_de' },
      { step: 2, field: 'han' },
    ]);
  });

  it('chỉ được dùng bước đứng trước, có trong kế hoạch, đúng trường bước đó cung cấp', () => {
    const kinds = ['create_event', 'send_announcement', 'create_task'] as const;
    expect(refProblem(2, NOTICE, kinds)).toBeNull();
    expect(refProblem(1, { content: '{{buoc1.tieu_de}}' }, kinds)).toMatch(/đứng trước/);
    expect(refProblem(3, { title: '{{buoc2.thoi_gian}}' }, kinds)).toMatch(/không có "thoi_gian"/);
    expect(refProblem(3, { title: '{{buoc9.tieu_de}}' }, kinds)).toMatch(/đứng trước/);
    expect(refProblem(3, { title: '{{buoc1.mat_khau}}' }, kinds)).toMatch(/không có "mat_khau"/);
  });

  it('mã bài tham chiếu bước tạo bài nháp', () => {
    expect(postRef('{{buoc2.id}}')).toBe(2);
    expect(postRef('123')).toBeNull();
    expect(postRef('{{buoc2.tieu_de}}')).toBeNull();
  });

  it('thay bằng kết quả thật; trường HTML được thoát trước khi chèn', () => {
    const results = new Map([[1, { tieu_de: 'Họp <b>PH</b> & GV', thoi_gian: '18:00 20/11/2026', lien_ket: 'https://pvh.edu.vn/lich-su-kien' }]]);
    const out = substitute({ title: 'Về {{buoc1.tieu_de}}', content: '<p>{{buoc1.tieu_de}}</p>', missing: '{{buoc5.tieu_de}}' }, results, ['content']);
    expect(out).toEqual({ title: 'Về Họp <b>PH</b> & GV', content: '<p>Họp &lt;b&gt;PH&lt;/b&gt; &amp; GV</p>', missing: '' });
  });

  it('thẻ xác nhận hiện chỗ trống dễ hiểu thay cho tham chiếu', () => {
    expect(previewRefs('Dự {{buoc1.tieu_de}} lúc {{buoc1.thoi_gian}}')).toBe('Dự «tiêu đề của bước 1» lúc «thời gian của bước 1»');
  });
});

describe('gom kế hoạch lúc đề xuất', () => {
  it('bỏ bước bị loại và mọi bước dựa vào nó, đánh số lại liên tục và viết lại tham chiếu', () => {
    const steps = [
      { kind: 'create_task' as const, data: { title: 'Việc riêng' } },
      { kind: 'create_event' as const, data: EVENT },
      { kind: 'send_announcement' as const, data: { ...NOTICE, content: 'Dự {{buoc2.tieu_de}}' } },
      { kind: 'create_task' as const, data: { title: 'Phòng {{buoc2.tieu_de}}' } },
      { kind: 'create_task' as const, data: { title: 'Phụ thuộc gián tiếp {{buoc4.tieu_de}}' } },
    ];
    // Bước 1 thiếu quyền: chỉ bước đó bị bỏ, các bước sau đánh số lại và tham chiếu buoc2 → buoc1.
    const a = compactPlan(steps, new Map([[1, 'Thiếu quyền giao việc']]));
    expect(a.dropped).toEqual([{ position: 1, kind: 'create_task', reason: 'Thiếu quyền giao việc' }]);
    expect(a.kept.map((s) => s.kind)).toEqual(['create_event', 'send_announcement', 'create_task', 'create_task']);
    expect(a.kept[1].data.content).toBe('Dự {{buoc1.tieu_de}}');
    expect(a.kept[3].data.title).toBe('Phụ thuộc gián tiếp {{buoc3.tieu_de}}');

    // Bước 2 (sự kiện) bị loại: bước 3, 4 dựa vào nó, bước 5 dựa vào bước 4 → bị bỏ theo.
    const b = compactPlan(steps, new Map([[2, 'Thiếu quyền tạo sự kiện']]));
    expect(b.kept.map((s) => s.data.title)).toEqual(['Việc riêng']);
    expect(b.dropped.map((d) => [d.position, d.reason])).toEqual([
      [2, 'Thiếu quyền tạo sự kiện'],
      [3, 'Dựa vào kết quả của bước 2 đã bị bỏ'],
      [4, 'Dựa vào kết quả của bước 2 đã bị bỏ'],
      [5, 'Dựa vào kết quả của bước 4 đã bị bỏ'],
    ]);
  });
});

describe('chạy kế hoạch', () => {
  it('bước bỏ chọn và bước dựa vào nó (kể cả gián tiếp) không chạy', () => {
    const sel = planSelection([
      { position: 1, selected: false, deps: [] },
      { position: 2, selected: true, deps: [1] },
      { position: 3, selected: true, deps: [2] },
      { position: 4, selected: true, deps: [] },
    ]);
    expect(sel.get(1)).toEqual({ run: false, reason: 'Đã bỏ chọn' });
    expect(sel.get(2)).toEqual({ run: false, reason: 'Dựa vào bước 1 không chạy' });
    expect(sel.get(3)).toEqual({ run: false, reason: 'Dựa vào bước 2 không chạy' });
    expect(sel.get(4)).toEqual({ run: true });
  });

  it('trạng thái chung: lỗi giữa chừng hoặc còn bước chưa chạy là FAILED; chỉ bỏ chọn vẫn DONE', () => {
    expect(planStatus([{ position: 1, status: 'DONE' }, { position: 2, status: 'SKIPPED' }])).toBe('DONE');
    expect(planStatus([{ position: 1, status: 'DONE' }, { position: 2, status: 'FAILED' }, { position: 3, status: 'NOT_RUN' }])).toBe('FAILED');
    expect(planStatus([{ position: 1, status: 'SKIPPED' }])).toBe('FAILED');
  });

  it('tin kết quả nói rõ bước nào xong, bước nào lỗi, bước nào chưa chạy, kèm liên kết', () => {
    const text = planSummary([
      { position: 1, status: 'DONE', message: 'Đã tạo sự kiện "Họp"', link: 'https://pvh.edu.vn/bgh/lich' },
      { position: 2, status: 'FAILED', message: 'Gửi thông báo: Bạn gửi quá nhiều thông báo' },
      { position: 3, status: 'NOT_RUN', message: 'Giao việc: chưa chạy vì bước trước bị lỗi' },
    ]);
    expect(text).toMatch(/^Kế hoạch dừng ở bước 2: đã xong 1 bước/);
    expect(text).toMatch(/không tự hoàn tác/);
    expect(text).toContain('✅ Bước 1: Đã tạo sự kiện "Họp"\n   https://pvh.edu.vn/bgh/lich');
    expect(text).toContain('⚠️ Bước 2: Gửi thông báo: Bạn gửi quá nhiều thông báo');
    expect(text).toContain('⏸ Bước 3: Giao việc: chưa chạy');
  });
});

describe('dữ liệu bước', () => {
  it('kiểm từng loại bước bằng schema riêng', () => {
    expect(planStepSchema.safeParse(EVENT).success).toBe(true);
    expect(planStepSchema.safeParse(NOTICE).success).toBe(true);
    expect(planStepSchema.safeParse(TASK).success).toBe(true);
    expect(planStepSchema.safeParse({ kind: 'submit_post', postId: '{{buoc2.id}}' }).success).toBe(true);
    expect(planStepSchema.safeParse({ kind: 'submit_post', postId: 'abc' }).success).toBe(false);
    expect(planStepSchema.safeParse({ kind: 'create_event', title: 'X', startAt: 'mai', endAt: 'kia' }).success).toBe(false);
    expect(planStepSchema.safeParse({ kind: 'remind_task', taskId: '1', message: 'x'.repeat(301) }).success).toBe(false);
    expect(planStepSchema.safeParse({ kind: 'delete_everything' }).success).toBe(false);
  });

  it('nội dung thông báo là văn bản thường: thoát HTML, tách đoạn, xuống dòng', () => {
    expect(textToHtml('Dòng 1\nDòng <2>\n\nĐoạn 2')).toBe('<p>Dòng 1<br>Dòng &lt;2&gt;</p><p>Đoạn 2</p>');
  });

  it('giờ hiển thị theo giờ Việt Nam, đủ ngày tháng năm', () => {
    expect(vnDateTime('2026-11-20T11:00:00Z')).toBe('18:00 20/11/2026');
    expect(vnDateTime('2026-11-20T17:30:00Z')).toBe('00:30 21/11/2026');
  });
});
