import { BrowserWindow } from "electron";
import sanitize from "sanitize-html";
import { pageText } from "./jobs";
import { sampleResumeHtml, sampleCoverHtml } from "./sampleTemplates";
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
    inline = (value: string) =>
      e(value).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>"),
    paragraphs = (s: string) =>
      s
        .split(/\n\s*\n/)
        .map((t) => "<p>" + inline(t).replace(/\n/g, "<br>") + "</p>")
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
    location: e([p.city, p.state, p.country].filter(Boolean).join(", ")),
    experience: r.experience
      .map(
        (x) =>
          '<div class="job"><div class="job-header"><div class="job-title-row"><span class="job-title">' +
          e(x.role) +
          " - " +
          e(x.company) +
          "</span>" +
          (x.projectName
            ? '<span class="job-title-separator">&middot;</span><span class="project-name-inline">' +
              e(x.projectName) +
              "</span>"
            : "") +
          '</div><div class="job-date">' +
          e(
            [
              x.dates,
              p.employment.find((source) => source.id === x.experienceId)
                ?.location,
            ]
              .filter(Boolean)
              .join(", "),
          ) +
          '</div></div><div class="project-block"><ul>' +
          x.bullets.map((b) => "<li>" + inline(b) + "</li>").join("") +
          "</ul></div></div>",
      )
      .join(""),
    education: p.educationRecords.length
      ? p.educationRecords
          .map(
            (x) =>
              '<div class="education-entry"><span class="edu-school">' +
              e(x.school) +
              '</span><span class="edu-detail">' +
              e([x.degree, x.discipline, x.dates].filter(Boolean).join(", ")) +
              "</span></div>",
          )
          .join("")
      : r.education
          .map((x) => '<div class="education-entry">' + e(x) + "</div>")
          .join(""),
    skillLines: r.skills
      .map((x) => '<p class="skill-line">' + inline(x) + "</p>")
      .join(""),
    coverLetterBody: paragraphs(
      r.coverLetter.replace(
        /(?:Best regards|Sincerely|Regards),?[\s\S]*$/i,
        "",
      ),
    ),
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
    summary: inline(r.summary).replace(/\n/g, "<br>"),
    skills: r.skills.map(e).join(", "),
    resume,
    coverLetter: cover,
    content: kind === "resume" ? resume : cover,
    date: e(a.date),
  };
  for (const [key, items] of Object.entries(r.legacySections || {})) {
    const camel = key.replace(/_([a-z])/g, (_, letter: string) =>
      letter.toUpperCase(),
    );
    if (key.endsWith("_tech_stack"))
      values[camel.replace(/TechStack$/, "") + "TechStackHtml"] = items.length
        ? '<div class="project-tech-stack"><span class="project-tech-label">Tech Stack:</span> ' +
          items.map(e).join(" &middot; ") +
          "</div>"
        : "";
    else
      values[camel + "Html"] =
        "<ul>" +
        items
          .map(
            (item) =>
              "<li>" + inline(item.replace(/^\s*[-*\u2022]\s*/, "")) + "</li>",
          )
          .join("") +
        "</ul>";
  }
  if (Object.keys(r.legacySections || {}).length)
    values.skillLines = r.skills
      .map((item) => '<div class="skill-line">' + inline(item) + "</div>")
      .join("");
  values.today = e(
    new Intl.DateTimeFormat("en-US", {
      timeZone: p.timezone,
      month: "long",
      day: "numeric",
      year: "numeric",
    }).format(new Date()),
  );
  const base =
    template || (kind === "resume" ? sampleResumeHtml : sampleCoverHtml);
  if (
    template &&
    !/\{\{(content|resume|coverLetter|coverLetterBody|experience|observeAiInvestigationHtml)\}\}/.test(
      template,
    )
  )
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
