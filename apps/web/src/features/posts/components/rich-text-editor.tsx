"use client";

import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import {
  BetweenHorizontalEnd,
  BetweenVerticalEnd,
  Columns3,
  PanelTop,
  Pencil,
  Redo2,
  Rows3,
  Trash,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useState } from "react";
import { cn, Skeleton } from "@/shared/ui";
import {
  GalleryDialog,
  ImageDialog,
  LinkDialog,
  VideoDialog,
  YoutubeDialog,
  type GalleryAttrs,
  type ImageAttrs,
  type VideoAttrs,
} from "./editor/block-dialogs";
import { EDITOR_BLOCKS, isDialogButton, TOOLBAR_GROUPS, type EditorDialog, type ToolbarItem } from "./editor/editor-blocks";
import { editorExtensions } from "./editor/extensions";
import { cleanPastedHtml } from "./editor/paste-cleanup";

interface Props {
  // HTML ban đầu; chỉ đọc một lần, sau đó trình soạn thảo tự giữ nội dung.
  initialHtml: string;
  onChange: (html: string) => void;
  // alt mặc định cho ảnh (tiêu đề bài).
  defaultAlt: string;
}

// Hộp thoại đang mở; `edit` = sửa khối media đang chọn thay vì chèn mới.
type OpenDialog = { type: EditorDialog; edit: boolean } | null;

const MEDIA_NODES: Partial<Record<string, EditorDialog>> = {
  figureImage: "image",
  gallery: "gallery",
  videoFigure: "video",
};

// Trình soạn thảo rich text (Tiptap). Mỗi khối của POST_BLOCKS có nút trên thanh công cụ (editor/editor-blocks.ts).
// HTML xuất ra luôn được server chuẩn hoá và lọc lại trước khi lưu.
export function RichTextEditor({ initialHtml, onChange, defaultAlt }: Props) {
  const [dialog, setDialog] = useState<OpenDialog>(null);

  const editor = useEditor({
    extensions: editorExtensions(),
    content: initialHtml,
    // Next.js render phía server: chỉ dựng editor sau khi hydrate.
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "rich-content rich-editor min-h-64 rounded-b-2xl border border-border-strong bg-surface p-4 outline-none",
        "aria-label": "Nội dung bài viết",
      },
      transformPastedHTML: cleanPastedHtml,
    },
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? "" : editor.getHTML()),
  });

  // Đọc lại trạng thái nút (đang bật, khối đang chọn) mỗi khi con trỏ/nội dung đổi.
  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor) return null;
      const selection = editor.state.selection;
      const selected = selection instanceof NodeSelection ? selection.node.type.name : null;
      const active = Object.fromEntries(
        Object.values(EDITOR_BLOCKS)
          .flat()
          .map((item: ToolbarItem) => [item.label, item.active?.(editor) ?? false]),
      );
      return { active, selected, inTable: editor.isActive("table") };
    },
  });

  if (!editor) return <Skeleton label="Đang tải trình soạn thảo…" />;
  const chain = () => editor.chain().focus();

  function openDialog(type: EditorDialog) {
    setDialog({ type, edit: false });
  }

  function insert(type: string, attrs: object, edit: boolean) {
    if (edit) chain().updateAttributes(type, attrs).run();
    else chain().insertContent({ type, attrs }).run();
    setDialog(null);
  }

  const selectedDialog = state?.selected ? MEDIA_NODES[state.selected] : undefined;
  const nodeAttrs = () => (editor.state.selection instanceof NodeSelection ? editor.state.selection.node.attrs : {});

  return (
    <div>
      <div
        role="toolbar"
        aria-label="Định dạng nội dung"
        className="sticky top-0 z-10 flex flex-nowrap items-center gap-1 overflow-x-auto rounded-t-2xl border border-b-0 border-border-strong bg-surface-muted p-2 md:flex-wrap"
      >
        {TOOLBAR_GROUPS.map((group, gi) => (
          <Fragment key={group.label}>
            {gi > 0 && <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-border-strong" />}
            <div role="group" aria-label={group.label} className="flex shrink-0 gap-1">
              {group.blocks.flatMap((key) =>
                (EDITOR_BLOCKS[key] as ToolbarItem[]).map((item) => (
                  <ToolButton
                    key={item.label}
                    label={item.label}
                    icon={item.icon}
                    on={state?.active[item.label] ?? false}
                    onClick={() => (isDialogButton(item) ? openDialog(item.dialog) : item.run(editor))}
                  />
                )),
              )}
            </div>
          </Fragment>
        ))}
        <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-border-strong" />
        <div role="group" aria-label="Hoàn tác" className="flex shrink-0 gap-1">
          <ToolButton label="Hoàn tác" icon={Undo2} onClick={() => chain().undo().run()} />
          <ToolButton label="Làm lại" icon={Redo2} onClick={() => chain().redo().run()} />
        </div>
        {selectedDialog && (
          <div role="group" aria-label="Khối đang chọn" className="flex shrink-0 gap-1">
            <ToolButton label="Sửa khối đang chọn" icon={Pencil} onClick={() => setDialog({ type: selectedDialog, edit: true })} />
          </div>
        )}
        {state?.inTable && <TableTools editor={editor} />}
      </div>
      <EditorContent editor={editor} />
      <p className="mt-1 text-xs text-muted">
        Kéo thả khối ảnh, album, video để đổi vị trí. Dán từ Word/Google Docs giữ tiêu đề, chữ đậm, danh sách, bảng.
      </p>

      {dialog?.type === "link" && (
        <LinkDialog
          initial={(editor.getAttributes("link").href as string | undefined) ?? ""}
          onClose={() => setDialog(null)}
          onSubmit={(href) => {
            if (href) chain().extendMarkRange("link").setLink({ href }).run();
            else chain().extendMarkRange("link").unsetLink().run();
            setDialog(null);
          }}
        />
      )}
      {dialog?.type === "youtube" && (
        <YoutubeDialog onClose={() => setDialog(null)} onSubmit={(id) => insert("youtubeEmbed", { videoId: id }, false)} />
      )}
      {dialog?.type === "image" && (
        <ImageDialog
          initial={dialog.edit ? (nodeAttrs() as ImageAttrs) : undefined}
          defaultAlt={defaultAlt}
          onClose={() => setDialog(null)}
          onSubmit={(attrs) => insert("figureImage", attrs, dialog.edit)}
        />
      )}
      {dialog?.type === "gallery" && (
        <GalleryDialog
          initial={dialog.edit ? (nodeAttrs() as GalleryAttrs) : undefined}
          onClose={() => setDialog(null)}
          onSubmit={(attrs) => insert("gallery", attrs, dialog.edit)}
        />
      )}
      {dialog?.type === "video" && (
        <VideoDialog
          initial={dialog.edit ? (nodeAttrs() as VideoAttrs) : undefined}
          onClose={() => setDialog(null)}
          onSubmit={(attrs) => insert("videoFigure", attrs, dialog.edit)}
        />
      )}
    </div>
  );
}

// Nút chỉ có icon: có aria-label và title (bước 29).
function ToolButton({ label, icon: Icon, on = false, onClick }: { label: string; icon: LucideIcon; on?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-xl transition-colors duration-150",
        on ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-primary-soft",
      )}
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

// Thao tác với bảng khi con trỏ đang trong bảng: thêm/xoá hàng–cột, bật/tắt hàng tiêu đề, xoá bảng.
function TableTools({ editor }: { editor: Editor }) {
  const chain = () => editor.chain().focus();
  const tools: { label: string; icon: LucideIcon; run: () => void }[] = [
    { label: "Thêm hàng bên dưới", icon: BetweenHorizontalEnd, run: () => chain().addRowAfter().run() },
    { label: "Xoá hàng", icon: Rows3, run: () => chain().deleteRow().run() },
    { label: "Thêm cột bên phải", icon: BetweenVerticalEnd, run: () => chain().addColumnAfter().run() },
    { label: "Xoá cột", icon: Columns3, run: () => chain().deleteColumn().run() },
    { label: "Bật/tắt hàng tiêu đề", icon: PanelTop, run: () => chain().toggleHeaderRow().run() },
    { label: "Xoá bảng", icon: Trash, run: () => chain().deleteTable().run() },
  ];
  return (
    <div role="group" aria-label="Bảng" className="flex shrink-0 gap-1 rounded-xl bg-primary-soft px-1">
      {tools.map((t) => (
        <ToolButton key={t.label} label={t.label} icon={t.icon} onClick={t.run} />
      ))}
    </div>
  );
}
