import type { CareerApplication, CareerProfile } from "./career";
const companyKey = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(incorporated|corporation|llc|inc|corp)$/, "");
export function isHttpsJobLink(value: string) {
  try {
    const url = new URL(value);
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export function normalizedJobUrl(raw: string) {
  try {
    const u = new URL(raw);
    u.hash = "";
    for (const key of [...u.searchParams.keys()])
      if (/^utm_|^(source|ref|referrer)$/i.test(key))
        u.searchParams.delete(key);
    return u.href.replace(/\/$/, "");
  } catch {
    return raw.trim().toLowerCase();
  }
}
/** Same six rejection rules as the supplied Apps Script, evaluated without spreadsheet recalculation. */
export function jobRuleReasons(
  profile: CareerProfile,
  applications: Pick<
    CareerApplication,
    "id" | "company" | "url" | "title" | "stack" | "excluded" | "createdAt"
  >[],
): Map<string, string[]> {
  const reasons = new Map<string, string[]>(),
    urls = new Set<string>(),
    pairs = new Set<string>(),
    companies = new Map<string, number>();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: profile.timezone,
  }).format(new Date());
  const blockedCompanies = new Set([
    ...profile.globalBlacklist.map(companyKey),
    ...profile.blacklist
      .filter((v) => !v.until || v.until >= today)
      .map((v) => companyKey(v.company)),
  ]);
  const allowedStacks = profile.allowedStacks.map((v) => v.toLowerCase());
  for (const a of [...applications].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  )) {
    const why: string[] = [],
      company = companyKey(a.company),
      url = normalizedJobUrl(a.url),
      pair = a.title.trim().toLowerCase() + "|" + company,
      count = (companies.get(company) || 0) + 1;
    if (a.url && !isHttpsJobLink(a.url)) why.push("Invalid application link");
    if (a.excluded) why.push("Excluded by source formatting");
    if (/micro1/i.test(a.url)) why.push("micro1 link");
    if (url && urls.has(url)) why.push("Duplicate application link");
    if (a.title && a.company && pairs.has(pair))
      why.push("Duplicate job title and company");
    if (blockedCompanies.has(company)) why.push("Blacklisted company");
    if (company && count > 3)
      why.push("More than three jobs from this company");
    if (
      a.stack &&
      (profile.stacksConfigured || profile.allowedStacks.length) &&
      !allowedStacks.some((v) => a.stack.toLowerCase().startsWith(v))
    )
      why.push("Resume type is not allowed");
    reasons.set(a.id, why);
    if (url) urls.add(url);
    pairs.add(pair);
    companies.set(company, count);
  }
  return reasons;
}
