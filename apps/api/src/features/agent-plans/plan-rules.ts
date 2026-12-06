import type { PlanStepKind, PlanStepStatus } from '@pvh/shared';

// Hàm thuần của kế hoạch nhiều bước (bước 39), có unit test ở plan-rules.spec.ts.
//
// Tham chiếu: chuỗi trong dữ liệu một bước có thể chứa {{buocN.truong}} để dùng kết quả của bước N đứng TRƯỚC nó
// (vd. thông báo nhắc tên và giờ của sự kiện vừa tạo, gửi duyệt bài nháp vừa tạo). Giá trị thay vào vẫn đi qua đúng bộ
// lọc của bước đích (service của nghiệp vụ đó) như mọi dữ liệu khác: không coi là sạch chỉ vì đến từ bước trước.

const TZ = 'Asia/Ho_Chi_Minh';
const REF = /\{\{\s*buoc(\d{1,2})\.([a-z_]+)\s*\}\}/g;

// Trường kết quả mỗi loại bước cung cấp cho bước sau.
export const RESULT_FIELDS: Record<PlanStepKind, readonly string[]> = {
  create_event: ['tieu_de', 'thoi_gian', 'dia_diem', 'lien_ket'],
  send_announcement: ['tieu_de'],
  create_task: ['tieu_de', 'han'],
  create_post_draft: ['tieu_de', 'id'],
  submit_post: ['tieu_de'],
  schedule_post: ['tieu_de'],
  remind_task: [],
  record_absence: [],
  create_substitution: [],
  // Bước 54: mã bài mạng xã hội và giờ đăng (tên trường theo quy ước snake_case của tham chiếu {{buocN.truong}}).
  share_to_social: ['id', 'thoi_gian'],
};

export const FIELD_NAMES: Record<string, string> = {
  tieu_de: 'tiêu đề',
  thoi_gian: 'thời gian',
  dia_diem: 'địa điểm',
  lien_ket: 'liên kết',
  han: 'hạn',
  id: 'mã bài',
};

export interface StepRef {
  step: number;
  field: string;
}

export interface PlanStepInput {
  kind: PlanStepKind;
  data: Record<string, unknown>;
}

// ───────────── Tham chiếu ─────────────

export function findRefs(value: unknown): StepRef[] {
  const out: StepRef[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') for (const m of v.matchAll(REF)) out.push({ step: Number(m[1]), field: m[2] });
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(value);
  return out;
}

export const refSteps = (value: unknown): number[] => [...new Set(findRefs(value).map((r) => r.step))].sort((a, b) => a - b);

// Kiểm tham chiếu của bước ở vị trí `position` (đánh số từ 1) với các bước đứng trước (`kinds[i]` = loại bước i + 1).
// Trả lý do tiếng Việt nếu sai, null nếu hợp lệ.
export function refProblem(position: number, data: unknown, kinds: readonly PlanStepKind[]): string | null {
  for (const ref of findRefs(data)) {
    if (ref.step >= position) return `Bước ${position} chỉ được dùng kết quả của bước đứng trước nó (đang dùng bước ${ref.step})`;
    const kind = kinds[ref.step - 1];
    if (!kind) return `Bước ${position} dùng kết quả của bước ${ref.step} không có trong kế hoạch`;
    if (!RESULT_FIELDS[kind].includes(ref.field)) {
      return `Bước ${ref.step} không có "${ref.field}" để bước ${position} dùng`;
    }
  }
  return null;
}

// Mã bài của bước gửi duyệt/hẹn đăng: số id có sẵn, hoặc {{buocN.id}} của bước tạo bài nháp.
export function postRef(postId: string): number | null {
  const m = /^\{\{\s*buoc(\d{1,2})\.id\s*\}\}$/.exec(postId.trim());
  return m ? Number(m[1]) : null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Thay {{buocN.truong}} bằng kết quả thật. `htmlKeys`: trường chứa HTML (nội dung bài) thì giá trị được thoát HTML trước
// khi chèn; sau đó cả trường vẫn đi qua bộ lọc nội dung của bước đích.
export function substitute<T>(data: T, results: ReadonlyMap<number, Record<string, string>>, htmlKeys: readonly string[] = []): T {
  const replace = (text: string, html: boolean) =>
    text.replace(REF, (_, step: string, field: string) => {
      const value = results.get(Number(step))?.[field] ?? '';
      return html ? escapeHtml(value) : value;
    });
  const walk = (v: unknown, html: boolean): unknown => {
    if (typeof v === 'string') return replace(v, html);
    if (Array.isArray(v)) return v.map((x) => walk(x, html));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, html || htmlKeys.includes(k))]));
    return v;
  };
  return walk(data, false) as T;
}

// Chữ hiển thị trên thẻ xác nhận thay cho tham chiếu chưa có giá trị: «tiêu đề của bước 1».
export function previewRefs(text: string): string {
  return text.replace(REF, (_, step: string, field: string) => `«${FIELD_NAMES[field] ?? field} của bước ${step}»`);
}

// ───────────── Gom kế hoạch lúc đề xuất ─────────────

export interface Dropped {
  position: number; // vị trí agent đưa (1..n)
  kind: PlanStepKind;
  reason: string;
}

// Bỏ các bước bị loại (thiếu quyền, dữ liệu sai) và mọi bước dựa vào chúng; đánh số lại liên tục và viết lại tham chiếu.
// `rejected`: vị trí gốc → lý do. Trả các bước còn lại (theo thứ tự) và danh sách bị bỏ (theo vị trí gốc).
export function compactPlan(
  steps: readonly PlanStepInput[],
  rejected: ReadonlyMap<number, string>,
): { kept: PlanStepInput[]; dropped: Dropped[]; renumber: Map<number, number> } {
  const dropped: Dropped[] = [];
  const out = new Set<number>();
  steps.forEach((step, i) => {
    const position = i + 1;
    const reason = rejected.get(position);
    if (reason) {
      out.add(position);
      dropped.push({ position, kind: step.kind, reason });
      return;
    }
    const dep = refSteps(step.data).find((n) => out.has(n));
    if (dep) {
      out.add(position);
      dropped.push({ position, kind: step.kind, reason: `Dựa vào kết quả của bước ${dep} đã bị bỏ` });
    }
  });
  const renumber = new Map<number, number>();
  const kept: PlanStepInput[] = [];
  steps.forEach((step, i) => {
    if (out.has(i + 1)) return;
    renumber.set(i + 1, kept.length + 1);
    kept.push(step);
  });
  const rewrite = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(REF, (_, step: string, field: string) => `{{buoc${renumber.get(Number(step)) ?? step}.${field}}}`);
    if (Array.isArray(v)) return v.map(rewrite);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rewrite(x)]));
    return v;
  };
  return { kept: kept.map((s) => ({ kind: s.kind, data: rewrite(s.data) as Record<string, unknown> })), dropped, renumber };
}

// ───────────── Chạy kế hoạch ─────────────

export interface RunStep {
  position: number;
  selected: boolean;
  deps: number[];
}

// Bước nào chạy, bước nào bỏ qua TRƯỚC khi chạy: bỏ chọn → SKIPPED; dựa vào bước bị bỏ (trực tiếp hay gián tiếp) → SKIPPED.
export function planSelection(steps: readonly RunStep[]): Map<number, { run: boolean; reason?: string }> {
  const out = new Map<number, { run: boolean; reason?: string }>();
  for (const s of [...steps].sort((a, b) => a.position - b.position)) {
    if (!s.selected) {
      out.set(s.position, { run: false, reason: 'Đã bỏ chọn' });
      continue;
    }
    const dep = s.deps.find((d) => out.get(d)?.run === false);
    out.set(s.position, dep ? { run: false, reason: `Dựa vào bước ${dep} không chạy` } : { run: true });
  }
  return out;
}

export interface StepOutcome {
  position: number;
  status: PlanStepStatus;
}

// Trạng thái chung: DONE khi mọi bước được chạy đều xong (và có ít nhất một bước chạy); có lỗi → FAILED.
export function planStatus(outcomes: readonly StepOutcome[]): 'DONE' | 'FAILED' {
  const ran = outcomes.filter((o) => o.status === 'DONE' || o.status === 'FAILED');
  return ran.length > 0 && ran.every((o) => o.status === 'DONE') && !outcomes.some((o) => o.status === 'NOT_RUN') ? 'DONE' : 'FAILED';
}

const STATUS_ICON: Record<PlanStepStatus, string> = { DONE: '✅', FAILED: '⚠️', SKIPPED: '➖', NOT_RUN: '⏸', PENDING: '•' };

// Tin kết quả: từng bước một dòng (đã xong kèm liên kết; lỗi kèm lý do; chưa chạy vì bước trước lỗi).
export function planSummary(
  steps: readonly { position: number; status: PlanStepStatus; message: string; link?: string | null }[],
): string {
  const done = steps.filter((s) => s.status === 'DONE').length;
  const failed = steps.find((s) => s.status === 'FAILED');
  const head = failed
    ? `Kế hoạch dừng ở bước ${failed.position}: đã xong ${done} bước, các bước sau không chạy. Các thứ đã tạo vẫn giữ nguyên (không tự hoàn tác).`
    : `Đã thực hiện xong ${done} bước.`;
  const lines = steps.map((s) => `${STATUS_ICON[s.status]} Bước ${s.position}: ${s.message}${s.link ? `\n   ${s.link}` : ''}`);
  return [head, ...lines].join('\n');
}

// ───────────── Hiển thị ─────────────

export function vnDateTime(iso: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hour12: false })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute} ${parts.day}/${parts.month}/${parts.year}`;
}

// Cắt gọn một đoạn chữ để đưa lên thẻ xác nhận (một dòng).
export const oneLine = (text: string, max: number) => {
  const t = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
