const htmlPolicy =
  "<meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'none'; style-src 'unsafe-inline' data:; img-src data:; font-src data:; base-uri 'none'; form-action 'none';\">";

export function profilePreviewHtml(html: string) {
  // Keep the document type first so the browser retains its original layout mode.
  let inserted = false;
  const result = html.replace(/<!--[\s\S]*?-->|<head\b[^>]*>/gi, match => {
    if (inserted || match.startsWith("<!--")) return match;
    inserted = true;
    return match + htmlPolicy;
  });
  if (inserted) return result;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return html.slice(0, doctype[0].length) + htmlPolicy + html.slice(doctype[0].length);
  return "<!doctype html>" + htmlPolicy + html;
}
