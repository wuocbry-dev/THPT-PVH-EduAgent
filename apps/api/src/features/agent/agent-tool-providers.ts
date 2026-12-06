import { AgentActionsAgentTools } from '../agent-actions/agent-actions.agent-tools.js';
import { AgentPlansAgentTools } from '../agent-plans/agent-plans.agent-tools.js';
import { AnnouncementsAgentTools } from '../announcements/announcements.agent-tools.js';
import { DocumentsAgentTools } from '../documents/documents.agent-tools.js';
import { LibraryAgentTools } from '../library/library.agent-tools.js';
import { PageContextAgentTools } from '../page-context/page-context.agent-tools.js';
import { PostsAgentTools } from '../posts/posts.agent-tools.js';
import { RoutinesAgentTools } from '../routines/routines.agent-tools.js';
import { SocialAgentTools, SocialConfirmAgentTools } from '../social/social.agent-tools.js';
import { SystemAgentTools } from '../system/system.agent-tools.js';
import { TasksAgentTools } from '../tasks/tasks.agent-tools.js';
import { TimetableAgentTools } from '../timetable/timetable.agent-tools.js';

// Thêm tool cho feature mới: thêm provider vào danh sách này, import module của feature trong AgentModule,
// và khai báo chế độ đọc/ghi của từng tool ở `readonly-tools.ts`.
export const TOOL_PROVIDERS = [
  PostsAgentTools,
  TasksAgentTools,
  SystemAgentTools,
  AgentActionsAgentTools,
  TimetableAgentTools,
  LibraryAgentTools,
  RoutinesAgentTools,
  // Bước 39: kế hoạch nhiều bước, đối tượng thông báo, tài liệu gửi kèm.
  AgentPlansAgentTools,
  AnnouncementsAgentTools,
  DocumentsAgentTools,
  // Bước 42: đọc trang người dùng đang xem (chỉ đọc, kiểm quyền qua service).
  PageContextAgentTools,
  // Bước 54: mạng xã hội (soạn, xem; hẹn/huỷ có xác nhận).
  SocialAgentTools,
  SocialConfirmAgentTools,
];

// Nhóm tool chỉ đề xuất thao tác chờ xác nhận 2 bước: bỏ hẳn khi tắt công tắc `agent.sensitive_tools`.
export const SENSITIVE_PROVIDERS = [AgentActionsAgentTools, RoutinesAgentTools, AgentPlansAgentTools, SocialConfirmAgentTools];
