/** Convert the supplied Apps Script presentation syntax without evaluating any script. */
function replaceSection(html: string, title: string, placeholder: string) {
  const heading = new RegExp(
    "<[^>]+class=[\"'][^\"']*section-title[^\"']*[\"'][^>]*>\\s*" +
      title +
      "\\s*</[^>]+>",
    "i",
  ).exec(html);
  if (!heading) return html;
  const before = html.slice(0, heading.index),
    starts = [...before.matchAll(/<div\s+class=["']section["'][^>]*>/gi)],
    start = starts.at(-1)?.index;
  if (start === undefined) return html;
  const tokens = /<\/?div\b[^>]*>/gi;
  tokens.lastIndex = start;
  let depth = 0,
    end = 0,
    match;
  while ((match = tokens.exec(html))) {
    depth += /^<\//.test(match[0]) ? -1 : 1;
    if (depth === 0) {
      end = tokens.lastIndex;
      break;
    }
  }
  if (!end) throw new Error("Template section is not closed: " + title);
  return (
    html.slice(0, start) +
    html.slice(start, heading.index + heading[0].length) +
    placeholder +
    "</div>" +
    html.slice(end)
  );
}
export function normalizeTemplate(input: string, kind: "resume" | "cover") {
  const documents = input
    .split(/(?=<!doctype\s+html)/i)
    .filter((s) => s.trim());
  let html =
    documents.find((s) =>
      kind === "cover"
        ? /coverLetterHtml|\{\{coverLetter/.test(s)
        : /companyExperience\d+Html|\{\{experience\}\}|\{\{resume\}\}/.test(s),
    ) ||
    documents[0] ||
    input;
  if (kind === "resume" && /companyExperience\d+Html/.test(html)) {
    html = replaceSection(html, "Experience", "{{experience}}");
    html = replaceSection(html, "Education", "{{education}}");
  }
  const aliases: Record<string, string> = {
    candidateName: "name",
    title: "jobTitle",
    todayText: "today",
    location: "location",
    summaryHtml: "summary",
    techStackHtml: "skillLines",
    coverLetterHtml: "coverLetterBody",
    linkedin: "linkedin",
    email: "email",
    phone: "phone",
  };
  html = html.replace(
    /<\?\s*if\s*\(data\.(linkedin|github)\)\s*\{\s*\?>([\s\S]*?)<\?\s*\}\s*\?>/g,
    "$2",
  );
  html = html.replace(
    /<\?[!=]+\s*data\.([\w]+)\s*\?>/g,
    (_, key: string) => "{{" + (aliases[key] || key) + "}}",
  );
  if (/<\?/.test(html))
    throw new Error(
      "Unsupported Apps Script logic. Use the supplied dynamic sample templates; scripts are never executed.",
    );
  if (kind === "cover")
    html = html.replace(
      /(Best\s+Regards,?\s*<\/div>\s*<div[^>]*>)[^<]*(<\/div>)/i,
      "$1{{name}}$2",
    );
  if (
    !/\{\{(content|resume|coverLetter|coverLetterBody|experience|observeAiInvestigationHtml)\}\}/.test(
      html,
    )
  )
    throw new Error(
      "Template needs {{content}}, {{experience}} or {{coverLetterBody}} to insert generated content.",
    );
  return html;
}
