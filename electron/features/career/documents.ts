import { isMainThread } from "node:worker_threads";
import { hostCall } from "./workerHost";
import {
  profileTemplateValues,
  templateDataKeys,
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
  const values: Record<string, string> = {};
  for (const key of templateDataKeys(base)) {
    const item = Object.hasOwn(local, key) ? local[key] : r.data[key];
    if (item === undefined)
      throw new Error("Missing template value: data." + key);
    if (typeof item !== "string")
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
  let textRange = 0;
  // Walk source tokens once. Inserted content is never reinterpreted as template syntax.
  const visible = [true];
  let output = "",
    cursor = 0;
  for (const token of base.matchAll(
    /\{\{(?:(#if )?data\.([a-z][a-zA-Z0-9]*)|\/if)\}\}/g,
  )) {
    if (visible.at(-1)) output += base.slice(cursor, token.index);
    if (token[1]) visible.push(visible.at(-1)! && !!values[token[2]]);
    else if (token[0] === "{{/if}}") {
      if (visible.length === 1)
        throw new Error("Unexpected closing template conditional.");
      visible.pop();
    } else if (visible.at(-1)) {
      while (ranges[textRange] && ranges[textRange].end < token.index!)
        textRange++;
      const range = ranges[textRange];
      const text =
        range &&
        range.start <= token.index! &&
        range.end >= token.index! + token[0].length - 1;
      output +=
        text && !Object.hasOwn(local, token[2])
          ? renderMarkdownValue(values[token[2]], blocks.has(range.parent))
          : escapeHtml(values[token[2]]);
    }
    cursor = token.index! + token[0].length;
  }
  if (visible.length !== 1) throw new Error("Unclosed template conditional.");
  output += base.slice(cursor);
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
