import { BrowserWindow } from "electron";
import sanitize from "sanitize-html";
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
/** Templates are presentation only. All generated values are escaped. No template JS is executed. */
export function sanitizeDocument(html: string) {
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
      "*": ["class", "id", "style"],
      a: ["href", "title"],
      img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan"],
    },
    allowedSchemes: ["https", "mailto"],
    allowedSchemesByTag: { img: ["data"] },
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
  const e = escapeHtml,
    paragraphs = (s: string) =>
      s
        .split(/\n\s*\n/)
        .map((t) => "<p>" + e(t).replace(/\n/g, "<br>") + "</p>")
        .join("");
  const resume =
    "<section><h2>Summary</h2>" +
    paragraphs(r.summary) +
    "</section><section><h2>Skills</h2><p>" +
    r.skills.map(e).join(" · ") +
    "</p></section><section><h2>Experience</h2>" +
    r.experience
      .map(
        (x) =>
          "<h3>" +
          e(x.role) +
          " · " +
          e(x.company) +
          "</h3><p>" +
          e(x.dates) +
          "</p><ul>" +
          x.bullets.map((b) => "<li>" + e(b) + "</li>").join("") +
          "</ul>",
      )
      .join("") +
    "</section><section><h2>Education</h2>" +
    r.education.map((t) => "<p>" + e(t) + "</p>").join("") +
    "</section>";
  const cover = paragraphs(r.coverLetter),
    contact = [
      p.email,
      p.phone,
      [p.city, p.state].filter(Boolean).join(", "),
      p.linkedin,
      p.github,
    ]
      .filter(Boolean)
      .map(e)
      .join(" · ");
  const values: Record<string, string> = {
    name: e(p.preferredName || p.name),
    fullName: e(p.name),
    email: e(p.email),
    phone: e(p.phone),
    city: e(p.city),
    state: e(p.state),
    linkedin: e(p.linkedin),
    github: e(p.github),
    contact,
    company: e(a.company),
    jobTitle: e(a.title),
    summary: paragraphs(r.summary),
    skills: r.skills.map(e).join(", "),
    resume,
    coverLetter: cover,
    content: kind === "resume" ? resume : cover,
    date: e(a.date),
  };
  const base =
    template ||
    "<html><head><style>@page{size:A4;margin:18mm}body{font:11pt/1.5 Arial;color:#18232b;max-width:760px;margin:auto}h1{font-size:26pt;margin-bottom:4px}h2{font-size:13pt;border-bottom:1px solid #b8c7c9;padding-bottom:4px}h3{font-size:11pt;margin-bottom:0}header p{font-size:9pt;color:#45575e}li{margin-bottom:4px}</style></head><body><header><h1>{{name}}</h1><p>{{contact}}</p></header>{{content}}</body></html>";
  if (template && !/\{\{(content|resume|coverLetter)\}\}/.test(template))
    throw new Error(
      "HTML template must contain {{content}}, {{resume}} or {{coverLetter}}. See template instructions.",
    );
  return secureHtml(
    base.replace(/\{\{([a-zA-Z]+)\}\}/g, (_, key: string) => values[key] ?? ""),
  );
}
async function isolatedDocument<T>(
  html: string,
  run: (w: BrowserWindow) => Promise<T>,
) {
  const w = new BrowserWindow({
    show: false,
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
      "data:text/html;charset=utf-8," + encodeURIComponent(secureHtml(html)),
    );
    return await run(w);
  } finally {
    w.destroy();
  }
}
export const printDocument = (html: string) =>
  isolatedDocument(html, (w) =>
    w.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
    }),
  );
export async function extractLinkedinText(html: string) {
  return pageText(html);
}
