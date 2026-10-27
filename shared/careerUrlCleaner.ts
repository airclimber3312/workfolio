export interface UrlCleanerRules {
  parameters: string[];
  removeTrailingSlash: boolean;
}
export const defaultUrlCleanerRules: UrlCleanerRules = {
  parameters: [
    "utm_*",
    "fbclid",
    "gclid",
    "ref",
    "trk",
    "ft_*",
    "source",
    "mobile",
    "width",
    "height",
    "bga",
    "needsRedirect",
    "jan1offset",
    "jun1offset",
    "src",
    "rx_*",
    "__jvsd",
    "__jvst",
    "mode",
    "iis",
    "jr_id",
    "iisn*",
    "_jvst",
    "_jvsd",
    "?mode",
    "rs",
    "lever-source",
    "jobSite",
    "application_source",
  ],
  removeTrailingSlash: true,
};
/** Match parameter names, never values. Keep unrelated raw query bytes and fragments intact. */
export function cleanJobUrl(value: string, rules: UrlCleanerRules) {
  const raw = value.trim();
  try {
    const url = new URL(raw);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return value;
  } catch {
    return value;
  }
  const decode = (text: string) => {
    try {
      return decodeURIComponent(text.replace(/\+/g, " "));
    } catch {
      return text;
    }
  };
  const matchers = rules.parameters
    .filter((p) => p.trim())
    .map(
      (p) =>
        new RegExp(
          "^" +
            decode(p.trim())
              .split("*")
              .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
              .join(".*") +
            "$",
          "i",
        ),
    );
  const hash = raw.indexOf("#"),
    fragment = hash < 0 ? "" : raw.slice(hash),
    base = hash < 0 ? raw : raw.slice(0, hash),
    question = base.indexOf("?");
  const path = question < 0 ? base : base.slice(0, question);
  const kept =
    question < 0
      ? []
      : base
          .slice(question + 1)
          .split("&")
          .filter(
            (part) =>
              part && !matchers.some((m) => m.test(decode(part.split("=")[0]))),
          );
  return (
    (rules.removeTrailingSlash ? path.replace(/\/$/, "") : path) +
    (kept.length ? "?" + kept.join("&") : "") +
    fragment
  );
}
