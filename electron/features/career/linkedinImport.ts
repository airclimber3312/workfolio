import fs from "node:fs/promises";
import path from "node:path";
import { Parser } from "htmlparser2";
import { sanitizeDocument } from "./documents";

/** Keep presentation styles; discard executable page payloads before applying size limits. */
export function normalizeLinkedinHtml(raw: string, limit = 5_000_000) {
  let html = sanitizeDocument(raw, [
    "data-*",
    "aria-*",
    "role",
    "dir",
    "lang",
    "hidden",
    "inert",
    "tabindex",
    "title",
  ]);
  if (Buffer.byteLength(html) > limit)
    html = html.replace(/<img\b[^>]*>/gi, "");
  if (Buffer.byteLength(html) > limit)
    throw new Error(
      "The cleaned profile and its styles are too large. Import a smaller saved HTML file.",
    );
  return html;
}
async function replaceAsync(
  source: string,
  regex: RegExp,
  replace: (match: RegExpExecArray) => Promise<string>,
) {
  let output = "",
    at = 0;
  for (const match of source.matchAll(regex)) {
    output +=
      source.slice(at, match.index) + (await replace(match as RegExpExecArray));
    at = match.index! + match[0].length;
  }
  return output + source.slice(at);
}
async function rewriteCssUrls(
  text: string,
  rewrite: (reference: string) => Promise<string>,
) {
  let result = "",
    cursor = 0,
    at = 0;
  while (at < text.length) {
    if (text.startsWith("/*", at)) {
      const end = text.indexOf("*/", at + 2);
      at = end < 0 ? text.length : end + 2;
      continue;
    }
    if (text[at] === '"' || text[at] === "'") {
      const quote = text[at++];
      while (at < text.length) {
        if (text[at] === "\\") at += 2;
        else if (text[at++] === quote) break;
      }
      continue;
    }
    const match = /^url\s*\(/i.exec(text.slice(at));
    if (!match || (at > 0 && /[\w-]/.test(text[at - 1]))) {
      at++;
      continue;
    }
    const start = at;
    at += match[0].length;
    while (/\s/.test(text[at] || "") && at < text.length) at++;
    const quote = text[at] === '"' || text[at] === "'" ? text[at++] : "";
    const valueStart = at;
    while (at < text.length) {
      if (text[at] === "\\") {
        at += 2;
        continue;
      }
      if (quote ? text[at] === quote : text[at] === ")") break;
      at++;
    }
    const reference = text.slice(valueStart, at).trim();
    if (quote) at++;
    while (at < text.length && /\s/.test(text[at])) at++;
    if (text[at] !== ")") continue;
    at++;
    // Embedded SVG can contain quotes, parentheses and HTML-looking text. Leave it intact.
    if (/^(?:data:|#)/i.test(reference)) continue;
    result +=
      text.slice(cursor, start) +
      'url("' +
      (await rewrite(reference.replace(/\\(["'()\\ ])/g, "$1"))) +
      '")';
    cursor = at;
  }
  return result + text.slice(cursor);
}
/** Browser "complete webpage" assets are bundled once; the viewer needs no network access. */
export async function importProfileHtml(file: string) {
  const root = await fs.realpath(path.dirname(file));
  const warnings = new Set<string>(),
    active = new Set<string>();
  let bytes = 0,
    files = 0;
  const missing = () =>
    warnings.add(
      "Some saved assets are missing. Keep the webpage's companion folder beside its HTML file and import again.",
    );
  const resolve = async (reference: string, from: string) => {
    if (/^data:/i.test(reference)) return reference;
    if (!reference || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference)) {
      if (reference && !reference.startsWith("#")) missing();
      return "";
    }
    try {
      const relative = decodeURIComponent(reference.split(/[?#]/)[0]);
      const target = await fs.realpath(
        path.resolve(path.dirname(from), relative),
      );
      if (!target.startsWith(root + path.sep)) return "";
      return target;
    } catch {
      missing();
      return "";
    }
  };
  const read = async (target: string) => {
    if (++files > 150)
      throw new Error("The saved page references too many assets.");
    const stat = await fs.stat(target);
    if (
      !stat.isFile() ||
      stat.size > 15_000_000 ||
      bytes + stat.size > 30_000_000
    )
      throw new Error("The saved page assets are too large.");
    bytes += stat.size;
    return fs.readFile(target);
  };
  const mimes: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".avif": "image/avif",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
  };
  const asset = async (reference: string, from: string) => {
    if (reference.trim().startsWith("#")) return reference;
    const target = await resolve(reference, from);
    if (!target || target.startsWith("data:")) return target;
    const mime = mimes[path.extname(target).toLowerCase()];
    if (!mime) return "";
    return (
      "data:" + mime + ";base64," + (await read(target)).toString("base64")
    );
  };
  const css = async (
    text: string,
    from: string,
    depth = 0,
  ): Promise<string> => {
    if (depth > 6) return "";
    text = await replaceAsync(
      text,
      /@import\s+(?:url\(\s*)?["']?([^"'\s);]+)["']?\s*\)?\s*([^;]*);/gi,
      async (match) => {
        const target = await resolve(match[1], from);
        if (
          !target ||
          target.startsWith("data:") ||
          path.extname(target).toLowerCase() !== ".css" ||
          active.has(target)
        )
          return "";
        active.add(target);
        const imported = await css(
          (await read(target)).toString("utf8"),
          target,
          depth + 1,
        );
        active.delete(target);
        return match[2].trim()
          ? "@media " + match[2] + "{" + imported + "}"
          : imported;
      },
    );
    return rewriteCssUrls(text, (reference) => asset(reference, from));
  };
  const stat = await fs.stat(file);
  if (stat.size > 100_000_000)
    throw new Error("Choose an HTML file under 100 MB.");
  const raw = await fs.readFile(file, "utf8");
  type Span = {
    start: number;
    end: number;
    kind: string;
    attrs: Record<string, string>;
    rules?: string;
  };
  const spans: Span[] = [];
  let style:
    | { start: number; content: number; attrs: Record<string, string> }
    | undefined;
  let script: number | undefined;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === "script") {
        script = parser.startIndex;
        return;
      }
      if (name === "style") {
        style = {
          start: parser.startIndex,
          content: parser.endIndex + 1,
          attrs,
        };
        return;
      }
      if (name === "link" || name === "img" || name === "meta" || attrs.style)
        spans.push({
          start: parser.startIndex,
          end: parser.endIndex + 1,
          kind: name,
          attrs,
        });
    },
    onclosetag(name) {
      if (name === "script" && script !== undefined) {
        spans.push({
          start: script,
          end: parser.endIndex + 1,
          kind: "script",
          attrs: {},
        });
        script = undefined;
      }
      if (name === "style" && style) {
        spans.push({
          start: style.start,
          end: parser.endIndex + 1,
          kind: "style",
          attrs: style.attrs,
          rules: raw.slice(style.content, parser.startIndex),
        });
        style = undefined;
      }
    },
  });
  parser.end(raw);
  const escape = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const tag = (name: string, attrs: Record<string, string>) =>
    "<" +
    name +
    Object.entries(attrs)
      .map(([key, value]) => " " + key + '="' + escape(value) + '"')
      .join("") +
    ">";
  let html = "",
    cursor = 0;
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    if (span.start < cursor) continue;
    html += raw.slice(cursor, span.start);
    cursor = span.end;
    const attrs = { ...span.attrs };
    if (span.kind === "script") continue;
    if (span.kind === "meta" && attrs["http-equiv"]?.toLowerCase() === "content-security-policy") continue;
    if (span.kind === "link") {
      if (!attrs.rel?.toLowerCase().split(/\s+/).includes("stylesheet"))
        continue;
      if (/^data:text\/css[;,]/i.test(attrs.href || "")) {
        html += tag("link", attrs);
        continue;
      }
      const target = await resolve(attrs.href || "", file);
      if (
        !target ||
        target.startsWith("data:") ||
        path.extname(target).toLowerCase() !== ".css"
      )
        continue;
      let rules = await css((await read(target)).toString("utf8"), target);
      if (attrs.media) rules = "@media " + attrs.media + "{" + rules + "}";
      html +=
        "<style>" + rules.replace(/<\/style/gi, "\\3c /style") + "</style>";
    } else if (span.kind === "style") {
      html +=
        tag("style", attrs) +
        (await css(span.rules || "", file)).replace(
          /<\/style/gi,
          "\\3c /style",
        ) +
        "</style>";
    } else {
      if (attrs.style) attrs.style = await css(attrs.style, file);
      if (span.kind === "img") {
        attrs.src = await asset(attrs.src || "", file);
        if (!attrs.srcset?.startsWith("data:")) delete attrs.srcset;
      }
      html += tag(span.kind, attrs);
    }
  }
  html += raw.slice(cursor);
  return {
    // This is an isolated, script-disabled document viewer, not a generated template.
    // Template sanitization discards SVG, form controls, document type and CSS attributes.
    html,
    warnings: [...warnings],
  };
}
