import {
  templateDataKeys,
  validTemplateKey,
} from "../../../shared/careerTemplateData";
/** Presentation syntax only: identifiers are preserved exactly; no template JS executes. */
export function normalizeTemplate(input: string, kind: "resume" | "cover") {
  const documents = input
    .split(/(?=<!doctype\s+html)/i)
    .filter((s) => s.trim());
  let html =
    documents.find((s) =>
      kind === "cover"
        ? /coverLetter/.test(s)
        : /experience|resume|Investigation/.test(s),
    ) ||
    documents[0] ||
    input;
  html = html.replace(
    /<\?\s*if\s*\(data\.([a-z][a-zA-Z0-9]*)\)\s*\{\s*\?>([\s\S]*?)<\?\s*\}\s*\?>/g,
    (_, key: string, body: string) =>
      "{{#if data." + key + "}}" + body + "{{/if}}",
  );
  html = html.replace(
    /<\?[!=]+\s*data\.([a-zA-Z][a-zA-Z0-9_]*)\s*\?>/g,
    (_, key: string) => "{{data." + key + "}}",
  );
  html = html.replace(
    /(?<!\{)\{data\.([a-z][a-zA-Z0-9]*)\}(?!\})/g,
    (_, key: string) => "{{data." + key + "}}",
  );
  html = html.replace(
    /\{\{\s*(#(?:if|each)\s+)?(?:data\.)?([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g,
    (_, condition: string, key: string) =>
      key === "this" && !condition
        ? "{{this}}"
        : "{{" +
          (condition ? condition.trim() + " " : "") +
          "data." +
          key +
          "}}",
  );
  if (/<\?/.test(html))
    throw new Error(
      "Unsupported Apps Script logic. Only data field substitution and simple conditional blocks are supported.",
    );
  const keys = templateDataKeys(html);
  if (!keys.length)
    throw new Error(
      "Template needs at least one {{data.camelCaseKey}} variable.",
    );
  for (const key of keys)
    if (!validTemplateKey(key))
      throw new Error("Template variable must be a safe camelCase key: " + key);
  return html;
}
