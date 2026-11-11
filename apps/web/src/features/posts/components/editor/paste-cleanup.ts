import { POST_ALIGN_VALUES, POST_BLOCKS } from "@pvh/shared";

// Bước 30 – làm sạch HTML dán từ Word / Google Docs trước khi Tiptap đọc: giữ tiêu đề, đậm, nghiêng, danh sách, bảng,
// căn chữ; bỏ mọi style, màu, phông, class lạ. Bộ lọc server (sanitizeContent) vẫn là chốt cuối.

const KEEP_CLASSES = new Set(POST_BLOCKS.flatMap((b) => Object.values(b.classes ?? {}).flat()));
const ALIGN = new RegExp(`text-align:\\s*(${POST_ALIGN_VALUES.join("|")})`, "i");

function styleOf(el: Element): string {
  return (el.getAttribute("style") ?? "").toLowerCase();
}

function wrap(el: Element, tag: string): void {
  const outer = el.ownerDocument.createElement(tag);
  el.replaceWith(outer);
  outer.append(el);
}

// Google Docs: chữ đậm/nghiêng/gạch chân nằm trong <span style="font-weight:700">…; cả đoạn dán được bọc trong
// <b style="font-weight:normal" id="docs-internal-guid-…"> (không phải chữ đậm).
function fromGoogleDocs(doc: Document): void {
  for (const b of doc.querySelectorAll('b[id^="docs-internal-guid"]')) b.replaceWith(...b.childNodes);
  for (const span of doc.querySelectorAll("span[style]")) {
    const style = styleOf(span);
    if (/font-weight:\s*(700|bold)/.test(style)) wrap(span, "strong");
    if (/font-style:\s*italic/.test(style)) wrap(span, "em");
    if (/text-decoration:[^;]*underline/.test(style)) wrap(span, "u");
    if (/text-decoration:[^;]*line-through/.test(style)) wrap(span, "s");
  }
}

// Word: mục danh sách là <p class="MsoListParagraph…"> với số/chấm đầu dòng trong <span style="mso-list:Ignore">.
// Gom các đoạn liên tiếp thành <ul>/<ol>.
function fromWord(doc: Document): void {
  for (const p of [...doc.querySelectorAll('p[class^="MsoListParagraph"], p[style*="mso-list"]')]) {
    const marker = p.querySelector('span[style*="mso-list:ignore" i], span[style*="mso-list: ignore" i]');
    const tag = /^\s*(\d+|[a-z])[.)]/i.test(marker?.textContent ?? "") ? "OL" : "UL";
    marker?.remove();
    // Đoạn liền trước đã được đổi thành danh sách cùng loại thì nối tiếp vào đó.
    const prev = p.previousElementSibling;
    let list = prev?.tagName === tag && prev.hasAttribute("data-word-list") ? prev : null;
    if (!list) {
      list = doc.createElement(tag.toLowerCase());
      list.setAttribute("data-word-list", "");
      p.before(list);
    }
    const li = doc.createElement("li");
    li.append(...p.childNodes);
    list.append(li);
    p.remove();
  }
  for (const list of doc.querySelectorAll("[data-word-list]")) list.removeAttribute("data-word-list");
}

export function cleanPastedHtml(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const el of doc.querySelectorAll("style, script, meta, link, title, xml, o\\:p")) el.remove();
  fromGoogleDocs(doc);
  fromWord(doc);
  for (const el of doc.body.querySelectorAll("*")) {
    const align = ALIGN.exec(styleOf(el))?.[1];
    el.removeAttribute("style");
    if (align && /^(P|H[1-6])$/.test(el.tagName)) el.setAttribute("style", `text-align:${align}`);
    const keep = [...el.classList].filter((c) => KEEP_CLASSES.has(c));
    el.removeAttribute("class");
    if (keep.length > 0) el.setAttribute("class", keep.join(" "));
    for (const attr of [...el.attributes]) {
      if (/^(on|lang|face|color|size|bgcolor|width|height|border|cellpadding|cellspacing|valign|align$)/i.test(attr.name)) {
        el.removeAttribute(attr.name);
      }
    }
  }
  // Tiêu đề cấp 1 của văn bản gốc thành tiêu đề mục (bài đã có tiêu đề riêng).
  for (const h1 of doc.body.querySelectorAll("h1")) {
    const h2 = doc.createElement("h2");
    h2.append(...h1.childNodes);
    h1.replaceWith(h2);
  }
  // Bỏ các thẻ chỉ dùng để trang trí (font, span) nhưng giữ chữ.
  for (const el of doc.body.querySelectorAll("font, span")) el.replaceWith(...el.childNodes);
  return doc.body.innerHTML;
}
