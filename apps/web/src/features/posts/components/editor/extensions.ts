import { mergeAttributes, Node, type Extensions } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import StarterKit from "@tiptap/starter-kit";
import {
  POST_ALIGN_VALUES,
  POST_CALLOUT_TONES,
  POST_IMAGE_DEFAULT_LAYOUT,
  POST_IMAGE_LAYOUTS,
  YOUTUBE_ID,
  type PostCalloutTone,
  type PostImageLayout,
} from "@pvh/shared";

// Bước 30 – các node của trình soạn, mỗi node xuất đúng HTML của một khối trong POST_BLOCKS (@pvh/shared). Ảnh/video
// lưu kèm data-media-id; server dựng lại src từ id khi lưu (src ở đây chỉ để xem trước).

export interface GalleryImage {
  mediaId: string;
  src: string;
  alt: string;
}

const caption = (el: HTMLElement) => el.querySelector("figcaption")?.textContent?.trim() ?? "";
const figureClass = (el: HTMLElement, allowed: readonly string[], fallback: string) =>
  allowed.find((c) => el.classList.contains(c)) ?? fallback;

// Ảnh có chú thích: <figure class="img img-…"><img data-media-id alt><figcaption>…</figcaption></figure>.
// Ảnh cũ (<img> trần, nội dung trước bước 30) được đọc thành khối này.
export const FigureImage = Node.create({
  name: "figureImage",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      mediaId: { default: null },
      src: { default: null },
      alt: { default: "" },
      caption: { default: "" },
      // Bước 50: ảnh mới mặc định "Tự động" (trang xem căn theo kích thước thật của ảnh).
      layout: { default: POST_IMAGE_DEFAULT_LAYOUT as PostImageLayout },
    };
  },

  parseHTML() {
    return [
      {
        tag: "figure.img",
        getAttrs: (el) => {
          const img = el.querySelector("img");
          if (!img) return false;
          return {
            mediaId: img.getAttribute("data-media-id"),
            src: img.getAttribute("src"),
            alt: img.getAttribute("alt") ?? "",
            caption: caption(el),
            layout: figureClass(el, POST_IMAGE_LAYOUTS, "img-center"),
          };
        },
      },
      {
        tag: "img[src]",
        getAttrs: (img) => ({
          mediaId: img.getAttribute("data-media-id"),
          src: img.getAttribute("src"),
          alt: img.getAttribute("alt") ?? "",
          layout: "img-full",
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const { mediaId, src, alt, caption: text, layout } = node.attrs;
    const img = ["img", { src, alt, ...(mediaId ? { "data-media-id": mediaId } : {}) }];
    return ["figure", { class: `img ${layout}` }, img, ...(text ? [["figcaption", {}, text]] : [])] as never;
  },

  addCommands() {
    return {
      setFigureImage:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    };
  },
});

// Album: <figure class="gallery" data-layout="grid"><img…>…<figcaption>…</figcaption></figure>.
export const Gallery = Node.create({
  name: "gallery",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      images: { default: [] as GalleryImage[] },
      caption: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "figure.gallery",
        getAttrs: (el) => ({
          images: [...el.querySelectorAll("img")].map((img) => ({
            mediaId: img.getAttribute("data-media-id") ?? "",
            src: img.getAttribute("src") ?? "",
            alt: img.getAttribute("alt") ?? "",
          })),
          caption: caption(el),
        }),
      },
    ];
  },

  renderHTML({ node }) {
    const images = (node.attrs.images as GalleryImage[]).map((i) => [
      "img",
      { src: i.src, alt: i.alt, ...(i.mediaId ? { "data-media-id": i.mediaId } : {}) },
    ]);
    const text = node.attrs.caption as string;
    return ["figure", { class: "gallery", "data-layout": "grid" }, ...images, ...(text ? [["figcaption", {}, text]] : [])] as never;
  },

  addCommands() {
    return {
      setGallery:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    };
  },
});

// Video tải lên: <figure class="video"><video data-media-id src controls></video><figcaption>…</figcaption></figure>.
export const VideoFigure = Node.create({
  name: "videoFigure",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return { mediaId: { default: null }, src: { default: null }, caption: { default: "" } };
  },

  parseHTML() {
    const attrs = (video: HTMLVideoElement | null, el: HTMLElement) =>
      video ? { mediaId: video.getAttribute("data-media-id"), src: video.getAttribute("src"), caption: caption(el) } : false;
    return [
      { tag: "figure.video", getAttrs: (el) => attrs(el.querySelector("video"), el) },
      { tag: "video[src]", getAttrs: (el) => attrs(el as HTMLVideoElement, el) },
    ];
  },

  renderHTML({ node }) {
    const { mediaId, src, caption: text } = node.attrs;
    const video = ["video", mergeAttributes({ src, controls: "", preload: "metadata", playsinline: "" }, mediaId ? { "data-media-id": mediaId } : {})];
    return ["figure", { class: "video" }, video, ...(text ? [["figcaption", {}, text]] : [])] as never;
  },

  addCommands() {
    return {
      setVideoFigure:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    };
  },
});

// Hộp nổi bật: <aside class="callout callout-info|callout-note">…</aside>, chứa các đoạn văn.
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return { tone: { default: "callout-info" as PostCalloutTone } };
  },

  parseHTML() {
    return [{ tag: "aside.callout", getAttrs: (el) => ({ tone: figureClass(el, POST_CALLOUT_TONES, "callout-info") }) }];
  },

  renderHTML({ node }) {
    return ["aside", { class: `callout ${node.attrs.tone}` }, 0];
  },

  addCommands() {
    return {
      toggleCallout:
        (tone) =>
        ({ commands, editor }) =>
          editor.isActive(this.name, { tone }) ? commands.lift(this.name) : commands.wrapIn(this.name, { tone }),
    };
  },
});

// Video YouTube: chỉ lưu id (<div class="embed-youtube" data-youtube-id>); trang xem tự dựng iframe youtube-nocookie.
export const YoutubeEmbed = Node.create({
  name: "youtubeEmbed",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return { videoId: { default: null } };
  },

  parseHTML() {
    return [
      {
        tag: "div.embed-youtube",
        getAttrs: (el) => {
          const id = el.getAttribute("data-youtube-id") ?? "";
          return YOUTUBE_ID.test(id) ? { videoId: id } : false;
        },
      },
    ];
  },

  renderHTML({ node }) {
    return ["div", { class: "embed-youtube", "data-youtube-id": node.attrs.videoId }];
  },

  addCommands() {
    return {
      setYoutube:
        (videoId) =>
        ({ commands }) =>
          YOUTUBE_ID.test(videoId) && commands.insertContent({ type: this.name, attrs: { videoId } }),
    };
  },
});

export function editorExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3, 4] },
      link: { openOnClick: false, protocols: ["mailto"] },
      // Không có khối mã trong POST_BLOCKS.
      code: false,
      codeBlock: false,
    }),
    TextAlign.configure({ types: ["heading", "paragraph"], alignments: [...POST_ALIGN_VALUES] }),
    TableKit.configure({ table: { resizable: false } }),
    FigureImage,
    Gallery,
    VideoFigure,
    Callout,
    YoutubeEmbed,
  ];
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    figureImage: {
      setFigureImage: (attrs: { mediaId: string; src: string; alt: string; caption: string; layout: PostImageLayout }) => ReturnType;
    };
    gallery: {
      setGallery: (attrs: { images: GalleryImage[]; caption: string }) => ReturnType;
    };
    videoFigure: {
      setVideoFigure: (attrs: { mediaId: string; src: string; caption: string }) => ReturnType;
    };
    callout: {
      toggleCallout: (tone: PostCalloutTone) => ReturnType;
    };
    youtubeEmbed: {
      setYoutube: (videoId: string) => ReturnType;
    };
  }
}
