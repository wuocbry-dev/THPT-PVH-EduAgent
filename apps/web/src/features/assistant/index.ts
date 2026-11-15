// Bước 42 – chatbot trợ lý dùng chung (nhân sự / học sinh / khách). Các Server Component ở đây đọc phiên đăng nhập: chỉ dùng
// trong Server Component (trang, khung cổng). Component client khai ngữ cảnh trang qua "@/shared/lib/assistant-page".
export { AssistantBubble } from "./components/assistant-bubble";
export { AssistantScreen, getAssistantViewer, PortalAssistant } from "./components/assistant-slots";
