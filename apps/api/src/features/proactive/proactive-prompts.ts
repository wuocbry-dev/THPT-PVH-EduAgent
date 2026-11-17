import type { AgentContext } from '../agent/agent-tool.js';
import { AGENT_TOOL_RULES, allowedToolNames } from '../agent/agent-tool-rules.js';
import { coreRules, joinPrompt, promptTime } from '../agent/prompts/core-rules.js';
import { asData, buildSystemPrompt } from '../agent/prompts/system-prompt.js';
import { renderSections, type BriefSection } from './brief-rules.js';

// Prompt của agent chủ động (bước 38). Mọi dữ liệu hệ thống (tiêu đề bài, tên việc, thông điệp lỗi, đường dẫn request,
// tên job…) là dữ liệu bên ngoài: luôn nằm trong khối đánh dấu <<<…>>> và đi qua `asData` (bỏ ký tự điều khiển,
// không để lọt dấu phân cách khối), giống chú thích ảnh ở bước 12.
// Bước 47: mọi prompt bắt đầu bằng lõi quy tắc chung `coreRules('background')` (thay đoạn an toàn chép tay), phần cố định
// đứng trước, tên người và giờ (tới phút) ở CUỐI để phần đầu giống hệt giữa các lượt.

// ───────────── Bản tin sáng ─────────────

const BRIEF_RULES = `Bạn là trợ lý của Trường THPT Phan Văn Hớn, viết bản tin buổi sáng cho một cán bộ, giáo viên của trường.
Nhiệm vụ: viết lại các mục trong khối BAN_TIN thành 3–6 câu tiếng Việt ngắn, dễ đọc trên điện thoại, ưu tiên việc cần làm ngay.
- Chỉ dùng đúng thông tin trong khối; không thêm, không đoán, không bịa số liệu hay tên.
- Giữ nguyên mọi con số, giờ, tên bài/việc/sự kiện.
- Không chào hỏi dài dòng, không dùng Markdown (không **, không #), không hỏi lại người đọc.`;

export function briefSystemPrompt(fullName: string, now = new Date()): string {
  return joinPrompt([coreRules('background'), BRIEF_RULES, `Người nhận bản tin: ${asData(fullName, 100)}.`, promptTime(now)]);
}

export function briefMessage(title: string, sections: BriefSection[]): string {
  return `Viết lại bản tin dưới đây.\n<<<BAN_TIN\n${asData(renderSections(title, sections), 4000)}\nBAN_TIN>>>`;
}

// ───────────── Trực hệ thống ─────────────

const OPS_RULES = `Bạn là trợ lý trực hệ thống cho quản trị viên website Trường THPT Phan Văn Hớn (NestJS, PostgreSQL, Redis/Memurai cho hàng đợi BullMQ, kho Cloudflare R2, bot Telegram, sao lưu pg_dump mỗi đêm).
Nhiệm vụ: một cảnh báo vừa được mở. Dùng các tool CHỈ ĐỌC (lỗi gần đây, hàng đợi, kiểm tra sức khoẻ, sao lưu, cấu hình) để tìm nguyên nhân có khả năng nhất, rồi viết:
1) Chẩn đoán: 1–3 câu, nêu từ lúc nào và ảnh hưởng gì (ví dụ "Redis không kết nối được từ 02:10, mọi hàng đợi dừng").
2) Gợi ý xử lý: 2–4 bước ngắn, cụ thể, người quản trị tự làm (ví dụ "Kiểm tra dịch vụ Memurai trên máy chủ", "Bấm Kiểm tra ngay sau khi khởi động lại").
- Bạn KHÔNG thực hiện được thao tác nào và không được nói là đã sửa, đã khởi động lại hay đã chạy lại gì.
- Không đoán bừa: thiếu dữ liệu thì nói rõ cần kiểm tra gì.
- Không nhắc khoá, mật khẩu, token, chuỗi kết nối hay URL; không dùng Markdown. Tối đa khoảng 12 dòng.`;

export function opsSystemPrompt(now = new Date()): string {
  return joinPrompt([coreRules('background'), OPS_RULES, promptTime(now)]);
}

export function opsMessage(alert: { kind: string; kindName: string; title: string; detail: string | null; openedAt: string }): string {
  return `Cảnh báo vừa mở (dữ liệu hệ thống):
<<<DU_LIEU_CANH_BAO
Loại: ${asData(alert.kindName, 80)} (${asData(alert.kind, 40)})
Tiêu đề: ${asData(alert.title, 200)}
Chi tiết: ${asData(alert.detail ?? '(không có)', 1000)}
Mở lúc: ${alert.openedAt}
DU_LIEU_CANH_BAO>>>
Hãy chẩn đoán và gợi ý xử lý.`;
}

// ───────────── Tác vụ định kỳ ─────────────

const ROUTINE_RULES = `ĐÂY LÀ TÁC VỤ TỰ ĐỘNG ĐỊNH KỲ do chính người dùng trên đặt trước (không phải tin nhắn trực tiếp):
- Bạn chỉ có tool xem dữ liệu; không tạo, sửa, duyệt, đăng hay gửi gì. Nếu yêu cầu cần thao tác, chỉ nêu việc người dùng nên tự làm.
- Không ai trả lời lại được lượt này: không hỏi lại, hãy làm tốt nhất với dữ liệu có và nói rõ phần không xem được (thiếu quyền).
- Viết kết quả ngắn gọn, dễ đọc trên điện thoại, không dùng Markdown.`;

// Tool đọc mà chủ tác vụ được phép, theo quyền ĐỌC LẠI lúc chạy (chủ mất quyền thì tool đó không còn).
export const routineToolNames = (ctx: AgentContext): string[] => allowedToolNames(ctx.user).filter((n) => AGENT_TOOL_RULES[n].mode === 'read');

// Prompt mặc định của người dùng + ràng buộc của tác vụ định kỳ (chỉ đọc, chạy tự động, không ai trả lời lại).
export function routineSystemPrompt(ctx: AgentContext, now = new Date()): string {
  return buildSystemPrompt(ctx, { toolNames: routineToolNames(ctx), extra: ROUTINE_RULES, now });
}

// Câu lệnh do chính chủ tác vụ viết và đã xác nhận nên là lời nhắn (yêu cầu); chỉ làm sạch ký tự điều khiển, dấu khối.
export function routineMessage(title: string, prompt: string): string {
  return `[Tác vụ định kỳ "${asData(title, 120)}"] ${asData(prompt, 500)}`;
}

// ───────────── Đôn đốc việc (bước 39) ─────────────

// Claude viết MỘT đoạn nhắc cho cả lần nhắc (không viết riêng từng người); hệ thống tự thêm "Chào <họ tên>," trước khi
// gửi. Dữ liệu chỉ có tên việc và hạn: không có tên người nhận, bài nộp hay nội dung trao đổi.
const FOLLOW_UP_RULES = `Bạn là trợ lý của Trường THPT Phan Văn Hớn, viết lời nhắc công việc gửi tới giáo viên, nhân sự.
Nhiệm vụ: viết MỘT đoạn nhắc lịch sự, ấm áp, ngắn (tối đa 300 ký tự) để nhắc những người chưa hoàn thành việc trong khối VIEC.
- Nêu đúng tên việc và hạn; mời hoàn thành hoặc báo khó khăn cho người giao.
- Không chào tên ai (hệ thống tự thêm "Chào <họ tên>,"), không nêu tên người khác, không thêm thông tin ngoài khối.
- Chỉ trả về đoạn nhắc, không Markdown, không dấu ngoặc kép bao quanh.`;

export function followUpSystemPrompt(now = new Date()): string {
  return joinPrompt([coreRules('background'), FOLLOW_UP_RULES, promptTime(now)]);
}

export function followUpMessage(task: { title: string; dueAt: string; overdue: boolean }): string {
  return `Viết lời nhắc cho việc sau.
<<<VIEC
Tên việc: ${asData(task.title, 200)}
Hạn: ${task.dueAt}${task.overdue ? ' (đã quá hạn)' : ''}
VIEC>>>`;
}
