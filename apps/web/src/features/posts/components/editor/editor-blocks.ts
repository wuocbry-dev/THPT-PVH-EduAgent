import type { Editor } from "@tiptap/core";
import { postBlock, type PostAlign, type PostBlockKey } from "@pvh/shared";
import {
  Bold,
  Film,
  Heading2,
  Heading3,
  Heading4,
  Image,
  Images,
  Info,
  Italic,
  Link,
  List,
  ListOrdered,
  MonitorPlay,
  Pilcrow,
  Quote,
  SeparatorHorizontal,
  StickyNote,
  Strikethrough,
  Table,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  Underline,
  type LucideIcon,
} from "lucide-react";

// Bước 30 – nút trên thanh công cụ cho TỪNG khối của POST_BLOCKS (@pvh/shared). Kiểu Record<PostBlockKey, …> bắt buộc
// đủ mọi khối: thêm khối mới ở @pvh/shared mà quên thêm nút ở đây thì `pnpm build` báo lỗi.

// Việc cần giao diện hỏi thêm (chọn ảnh, nhập link…) do RichTextEditor xử lý.
export type EditorDialog = "link" | "image" | "gallery" | "video" | "youtube";

export interface ToolbarButton {
  label: string;
  icon: LucideIcon;
  // Đang bật (tô màu nút).
  active?: (editor: Editor) => boolean;
  run: (editor: Editor) => void;
}

export interface ToolbarDialogButton {
  label: string;
  icon: LucideIcon;
  active?: (editor: Editor) => boolean;
  dialog: EditorDialog;
}

export type ToolbarItem = ToolbarButton | ToolbarDialogButton;

const chain = (editor: Editor) => editor.chain().focus();
const align = (value: PostAlign, label: string, icon: LucideIcon): ToolbarButton => ({
  label,
  icon,
  active: (e) => e.isActive({ textAlign: value }),
  run: (e) => chain(e).setTextAlign(value).run(),
});

export const EDITOR_BLOCKS = {
  paragraph: [
    { label: "Đoạn văn", icon: Pilcrow, active: (e) => e.isActive("paragraph"), run: (e) => chain(e).setParagraph().run() },
  ],
  heading: ([2, 3, 4] as const).map((level) => ({
    label: `Tiêu đề mục cấp ${level - 1}`,
    icon: level === 2 ? Heading2 : level === 3 ? Heading3 : Heading4,
    active: (e: Editor) => e.isActive("heading", { level }),
    run: (e: Editor) => chain(e).toggleHeading({ level }).run(),
  })),
  inline: [
    { label: "In đậm", icon: Bold, active: (e) => e.isActive("bold"), run: (e) => chain(e).toggleBold().run() },
    { label: "In nghiêng", icon: Italic, active: (e) => e.isActive("italic"), run: (e) => chain(e).toggleItalic().run() },
    { label: "Gạch chân", icon: Underline, active: (e) => e.isActive("underline"), run: (e) => chain(e).toggleUnderline().run() },
    { label: "Gạch ngang", icon: Strikethrough, active: (e) => e.isActive("strike"), run: (e) => chain(e).toggleStrike().run() },
  ],
  list: [
    { label: "Danh sách chấm", icon: List, active: (e) => e.isActive("bulletList"), run: (e) => chain(e).toggleBulletList().run() },
    { label: "Danh sách số", icon: ListOrdered, active: (e) => e.isActive("orderedList"), run: (e) => chain(e).toggleOrderedList().run() },
  ],
  quote: [
    { label: "Trích dẫn", icon: Quote, active: (e) => e.isActive("blockquote"), run: (e) => chain(e).toggleBlockquote().run() },
  ],
  link: [{ label: "Liên kết", icon: Link, active: (e) => e.isActive("link"), dialog: "link" }],
  align: [
    align("left", "Căn trái", TextAlignStart),
    align("center", "Căn giữa", TextAlignCenter),
    align("right", "Căn phải", TextAlignEnd),
    align("justify", "Căn đều", TextAlignJustify),
  ],
  divider: [{ label: postBlock("divider").label, icon: SeparatorHorizontal, run: (e) => chain(e).setHorizontalRule().run() }],
  callout: [
    {
      label: "Hộp thông tin",
      icon: Info,
      active: (e) => e.isActive("callout", { tone: "callout-info" }),
      run: (e) => chain(e).toggleCallout("callout-info").run(),
    },
    {
      label: "Hộp lưu ý / lời kêu gọi",
      icon: StickyNote,
      active: (e) => e.isActive("callout", { tone: "callout-note" }),
      run: (e) => chain(e).toggleCallout("callout-note").run(),
    },
  ],
  table: [
    {
      label: "Chèn bảng",
      icon: Table,
      active: (e) => e.isActive("table"),
      run: (e) => chain(e).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
  ],
  image: [{ label: postBlock("image").label, icon: Image, dialog: "image" }],
  gallery: [{ label: postBlock("gallery").label, icon: Images, dialog: "gallery" }],
  video: [{ label: postBlock("video").label, icon: Film, dialog: "video" }],
  youtube: [{ label: postBlock("youtube").label, icon: MonitorPlay, dialog: "youtube" }],
} satisfies Record<PostBlockKey, ToolbarItem[]>;

// Nhóm nút trên thanh công cụ (theo thứ tự hiển thị); mọi khối phải nằm trong đúng một nhóm.
export const TOOLBAR_GROUPS = [
  { label: "Kiểu đoạn", blocks: ["paragraph", "heading"] },
  { label: "Định dạng chữ", blocks: ["inline", "link"] },
  { label: "Căn chữ", blocks: ["align"] },
  { label: "Danh sách và trích dẫn", blocks: ["list", "quote", "callout", "divider"] },
  { label: "Bảng", blocks: ["table"] },
  { label: "Ảnh và video", blocks: ["image", "gallery", "video", "youtube"] },
] as const satisfies readonly { label: string; blocks: readonly PostBlockKey[] }[];

// Khối chưa nằm trong nhóm nào thì kiểu dưới đây không phải `never` và dòng gán báo lỗi khi build.
type UngroupedBlock = Exclude<PostBlockKey, (typeof TOOLBAR_GROUPS)[number]["blocks"][number]>;
export const ALL_BLOCKS_GROUPED: [UngroupedBlock] extends [never] ? true : UngroupedBlock = true;

export const isDialogButton = (item: ToolbarItem): item is ToolbarDialogButton => "dialog" in item;
