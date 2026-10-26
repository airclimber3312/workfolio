import { Marked } from "marked";
import sanitize from "sanitize-html";

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
const markdown = new Marked({
  gfm: true,
  breaks: true,
  async: false,
  renderer: {
    html: ({ text }) =>
      /^<\/?u\s*>$/i.test(text.trim()) ? text : escape(text),
  },
});
const clean = (html: string) =>
  sanitize(html, {
    allowedTags: [
      "p",
      "br",
      "strong",
      "em",
      "u",
      "del",
      "s",
      "ul",
      "ol",
      "li",
      "blockquote",
      "pre",
      "code",
      "a",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "hr",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
    ],
    allowedAttributes: {
      a: ["href", "title"],
      ol: ["start"],
      th: ["align"],
      td: ["align"],
    },
    allowedSchemes: ["https", "mailto"],
    allowProtocolRelative: false,
  });

/** No HTML, attributes, scripts or CSS from an AI string are trusted. Only <u> is accepted as raw HTML. */
export function renderMarkdownValue(value: string, allowBlocks: boolean) {
  const tokens = markdown.lexer(value);
  const block =
    allowBlocks &&
    (value.includes("\n") ||
      tokens.some((token) => !["paragraph", "space"].includes(token.type)));
  const html = clean(
    (block ? markdown.parse(value) : markdown.parseInline(value)) as string,
  ).trim();
  return block
    ? `<div class="career-markdown">${html}</div>`
    : `<span class="career-markdown">${html}</span>`;
}

export const documentMarkdownStyles = `.career-markdown{white-space:normal}.career-markdown p{margin:0 0 .65em}.career-markdown p:last-child{margin-bottom:0}.career-markdown ul,.career-markdown ol{margin:.3em 0 .65em;padding-left:1.4em}.career-markdown li{margin:0 0 .3em}.career-markdown li:last-child{margin-bottom:0}.career-markdown li>p{margin:0}.career-markdown blockquote{margin:.5em 0;padding-left:1em;border-left:2px solid currentColor}.career-markdown pre{white-space:pre-wrap}.career-markdown table{border-collapse:collapse}.career-markdown th,.career-markdown td{padding:.2em .5em;text-align:left}`;
