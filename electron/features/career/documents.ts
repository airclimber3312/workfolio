import { isMainThread } from "node:worker_threads";
import { hostCall } from "./workerHost";
import {
  profileTemplateValues,
  templateDataKeys,
  templateArrayKeys,
} from "../../../shared/careerTemplateData";
import { normalizeTemplate } from "./templateImport";
import type { BrowserWindow } from "electron";
import sanitize from "sanitize-html";
import { Parser } from "htmlparser2";
import { renderMarkdownValue, documentMarkdownStyles } from "./markdown";
import { pageText } from "./jobs";
import type {
  CareerProfile,
  CareerApplication,
  GeneratedCareer,
} from "../../../shared/career";
export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const documentCsp =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'";
/** Templates are presentation only. Generated Markdown is sanitized. No template JS is executed. */
export function sanitizeDocument(html: string, extraAttributes: string[] = []) {
  return sanitize(html, {
    allowedTags: [
      ...sanitize.defaults.allowedTags,
      "html",
      "head",
      "body",
      "style",
      "img",
    ],
    allowedAttributes: {
      "*": ["class", "id", "style", ...extraAttributes],
      a: ["href", "title"],
      img: ["src", "alt", "width", "height"],
      style: ["media", "type"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan"],
    },
    allowedSchemes: ["https", "mailto"],
    allowedSchemesByTag: { img: ["data"] },
    nonBooleanAttributes: sanitize.defaults.nonBooleanAttributes.filter(
      (name) => name !== "hidden" && name !== "inert",
    ),
    allowVulnerableTags: true,
    nonTextTags: ["script", "textarea", "option", "noscript"],
    parser: { decodeEntities: true },
  });
}
export function secureHtml(html: string) {
  return (
    '<!doctype html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="' +
    documentCsp +
    '">' +
    "<style>" +
    documentMarkdownStyles +
    "</style>" +
    sanitizeDocument(html)
  );
}
export function renderDocument(
  p: CareerProfile,
  a: CareerApplication,
  r: GeneratedCareer,
  kind: "resume" | "cover",
  template?: string,
) {
  if (!template?.trim())
    throw new Error(
      "Import and select a " +
        (kind === "resume" ? "resume" : "cover letter") +
        " HTML template for this profile before generating.",
    );
  if (!r.data)
    throw new Error(
      "This saved generation uses the old document format. Regenerate it using this template's Markdown fields.",
    );
  const base = normalizeTemplate(template, kind);
  const local = profileTemplateValues(p, {
    company: a.company,
    jobTitle: a.title,
    date: a.date,
  });
  const arrayKeys = new Set(templateArrayKeys(base));
  const values: Record<string, string | string[]> = {};
  for (const key of templateDataKeys(base)) {
    const item = Object.hasOwn(local, key) ? local[key] : r.data[key];
    if (item === undefined)
      throw new Error("Missing template value: data." + key);
    if (arrayKeys.has(key)) {
      if (
        !Array.isArray(item) ||
        item.length > 200 ||
        item.some((entry) => typeof entry !== "string")
      )
        throw new Error(
          "Template loop value must be an array of text: data." + key,
        );
    } else if (typeof item !== "string")
      throw new Error("Template value must be text: data." + key);
    values[key] = item;
  }
  // Only text nodes may render generated Markdown. Attributes and local contact values stay escaped.
  const ranges: { start: number; end: number; parent: string }[] = [],
    stack: string[] = [];
  const raw = new Set(["style", "script", "textarea", "title"]);
  const parser = new Parser(
    {
      onopentag(name) {
        stack.push(name);
      },
      onclosetag(name) {
        const at = stack.lastIndexOf(name);
        if (at >= 0) stack.splice(at);
      },
      ontext() {
        if (!stack.some((name) => raw.has(name)))
          ranges.push({
            start: parser.startIndex,
            end: parser.endIndex,
            parent: stack.at(-1) || "body",
          });
      },
    },
    { decodeEntities: false },
  );
  parser.end(base);
  const blocks = new Set([
    "body",
    "main",
    "div",
    "section",
    "article",
    "aside",
    "td",
    "th",
    "blockquote",
    "li",
  ]);
  type Node =
    | { type: "literal"; value: string }
    | { type: "value"; key: string; offset: number; length: number }
    | { type: "if"; key: string; children: Node[] }
    | { type: "each"; key: string; children: Node[] };
  const root: Node[] = [];
  const frames: { type: "root" | "if" | "each"; children: Node[] }[] = [
    { type: "root", children: root },
  ];
  let cursor = 0;
  for (const token of base.matchAll(
    /\{\{\s*(?:(#if|#each)\s+data\.([a-z][a-zA-Z0-9]*)|(this|data\.[a-z][a-zA-Z0-9]*)|\/(if|each))\s*\}\}/g,
  )) {
    const children = frames.at(-1)!.children;
    children.push({ type: "literal", value: base.slice(cursor, token.index) });
    if (token[1]) {
      const node: Extract<Node, { type: "if" | "each" }> = {
        type: token[1] === "#if" ? "if" : "each",
        key: token[2],
        children: [],
      };
      children.push(node);
      frames.push({ type: node.type, children: node.children });
    } else if (token[4]) {
      if (frames.length === 1 || frames.at(-1)!.type !== token[4])
        throw new Error(
          "Unexpected closing template " +
            (token[4] === "if" ? "conditional" : "loop") +
            ".",
        );
      frames.pop();
    } else {
      if (token[3] === "this" && !frames.some((frame) => frame.type === "each"))
        throw new Error("{{this}} must be inside a template loop.");
      children.push({
        type: "value",
        key: token[3] === "this" ? "this" : token[3].slice(5),
        offset: token.index!,
        length: token[0].length,
      });
    }
    cursor = token.index! + token[0].length;
  }
  if (frames.length !== 1)
    throw new Error(
      "Unclosed template " +
        (frames.at(-1)!.type === "if" ? "conditional" : "loop") +
        ".",
    );
  root.push({ type: "literal", value: base.slice(cursor) });
  const render = (nodes: Node[], current?: string): string =>
    nodes
      .map((node): string => {
        if (node.type === "literal") return node.value;
        const value = node.key === "this" ? current : values[node.key];
        if (node.type === "if")
          return (Array.isArray(value) ? value.length > 0 : !!value)
            ? render(node.children, current)
            : "";
        if (node.type === "each")
          return (value as string[])
            .map((item) => render(node.children, item))
            .join("");
        if (typeof value !== "string")
          throw new Error(
            "Use a template loop to render array field: data." + node.key,
          );
        const range = ranges.find(
          (range) =>
            range.start <= node.offset &&
            range.end >= node.offset + node.length - 1,
        );
        return range && (node.key === "this" || !Object.hasOwn(local, node.key))
          ? renderMarkdownValue(value, blocks.has(range.parent))
          : escapeHtml(value);
      })
      .join("");
  const output = render(root);
  return secureHtml(output);
}

async function isolatedDocument<T>(
  html: string,
  run: (w: BrowserWindow) => Promise<T>,
  prepared = false,
) {
  const { BrowserWindow } = require("electron") as typeof import("electron");
  const w = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      javascript: false,
      partition: "career-document-" + crypto.randomUUID(),
    },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  w.webContents.session.webRequest.onBeforeRequest((details, cb) =>
    cb({ cancel: !details.url.startsWith("data:text/html") }),
  );
  try {
    await w.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(prepared ? html : secureHtml(html)),
    );
    return await run(w);
  } finally {
    w.destroy();
  }
}
export const printDocument = (
  html: string,
  prepared = false,
): Promise<Buffer> =>
  !isMainThread
    ? hostCall("print", secureHtml(html)).then((value) => Buffer.from(value))
    : isolatedDocument(
        html,
        (w) =>
          w.webContents.printToPDF({
            printBackground: true,
            preferCSSPageSize: true,
          }),
        prepared,
      );
export async function extractLinkedinText(html: string) {
  return pageText(html);
}
