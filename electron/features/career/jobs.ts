import { isHttpsJobLink } from "../../../shared/careerRules";
import https from "node:https";
import http from "node:http";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { CareerApplication, CareerProfile } from "../../../shared/career";
import { salaryFromDescription } from "../../../shared/careerSalary";

export const normalizeCompany = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(incorporated|corporation|llc|inc|corp)$/, "");
export function blockedReason(
  p: CareerProfile,
  a: CareerApplication,
  today = new Date().toISOString().slice(0, 10),
) {
  const company = normalizeCompany(a.company),
    block = p.blacklist.find(
      (b) =>
        normalizeCompany(b.company) === company &&
        (!b.until || b.until >= today),
    );
  if (a.excluded) return "Application link excluded by workbook formatting.";
  if (p.globalBlacklist.some((name) => normalizeCompany(name) === company))
    return "Globally blacklisted company.";
  if (block)
    return "Blacklisted company" + (block.reason ? ": " + block.reason : "");
  if (
    a.stack &&
    (p.stacksConfigured || p.allowedStacks.length) &&
    !p.allowedStacks.some((s) =>
      a.stack.toLowerCase().startsWith(s.toLowerCase()),
    )
  )
    return "Technology stack is not allowed for this profile.";
  return "";
}
export function salarySummary(p: CareerProfile, a: CareerApplication) {
  const multiplier = a.salaryPeriod === "Hourly" ? p.hoursPerYear : 1;
  return {
    annualMin: a.salaryMin * multiplier,
    annualMax: a.salaryMax * multiplier,
    hourlyMin: (a.salaryMin * multiplier) / p.hoursPerYear,
    hourlyMax: (a.salaryMax * multiplier) / p.hoursPerYear,
  };
}
export function overview(p: CareerProfile, apps: CareerApplication[]) {
  const dates = [...new Set(apps.map((a) => a.date))].sort().reverse();
  return dates.map((date) => {
    const rows = apps.filter((a) => a.date === date),
      applied = rows.filter(
        (a) => a.status === "Applied" && !a.excluded,
      ).length;
    return {
      date,
      total: rows.length,
      applied,
      bidCost: Number((applied * p.bidRate).toFixed(2)),
    };
  });
}
function publicAddress(ip: string) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224 ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  return (
    isIP(ip) === 6 && /^2[0-9a-f]{3}:/i.test(ip) && !/^2001:(db8|0:)/i.test(ip)
  );
}
/** DNS is resolved and pinned for every hop; renderer URLs cannot probe localhost/LAN. */
export async function fetchJobPage(
  raw: string,
  depth = 0,
): Promise<{ status: number; text: string; url: string }> {
  const u = new URL(raw);
  if (
    !["http:", "https:"].includes(u.protocol) ||
    u.username ||
    u.password ||
    (u.port && u.port !== (u.protocol === "http:" ? "80" : "443"))
  )
    throw new Error(
      "Job links must use public HTTP or HTTPS addresses on their standard ports.",
    );
  const addresses = await lookup(u.hostname.replace(/^\[|\]$/g, ""), {
    all: true,
  });
  if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
    throw new Error(
      "Local, private and reserved network addresses cannot be checked.",
    );
  const pinned = addresses[0];
  const result = await new Promise<{
    status: number;
    text: string;
    location?: string;
  }>((resolve, reject) => {
    const request = (u.protocol === "http:" ? http : https).get(
      u,
      {
        headers: {
          "User-Agent": "Workfolio/1.4 (job link validation)",
          Accept: "text/html,application/json",
        },
        lookup: ((_host: any, _options: any, callback: any) =>
          callback(null, pinned.address, pinned.family)) as any,
      },
      (response) => {
        const status = response.statusCode || 0;
        if (status >= 300 && status < 400) {
          response.resume();
          resolve({ status, text: "", location: response.headers.location });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 2_000_000) {
            request.destroy(
              new Error(
                "Job page exceeds 2 MB. Paste its description manually.",
              ),
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({ status, text: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    request.setTimeout(15000, () =>
      request.destroy(new Error("Job website timed out.")),
    );
    request.on("error", reject);
  });
  if (result.location) {
    if (depth >= 4) throw new Error("Too many job website redirects.");
    return fetchJobPage(new URL(result.location, u).href, depth + 1);
  }
  return { ...result, url: u.href };
}
export function pageText(html: string) {
  return html
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100000);
}
export function postingMetadata(html: string) {
  const candidates: any[] = [];
  const visit = (value: any) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") {
      if ([].concat(value["@type"] || []).includes("JobPosting" as never))
        candidates.push(value);
      if (value["@graph"]) visit(value["@graph"]);
    }
  };
  for (const match of html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  ))
    try {
      visit(JSON.parse(match[1]));
    } catch {}
  const job = candidates[0];
  return job
    ? {
        title: pageText(job.title || ""),
        company: pageText(job.hiringOrganization?.name || ""),
        description: pageText(job.description || ""),
      }
    : {
        title: pageText(
          html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "",
        ),
        company: "",
        description: "",
      };
}
export async function validateApplication(
  p: CareerProfile,
  a: CareerApplication,
): Promise<CareerApplication> {
  const checkedAt = Date.now(),
    reason = blockedReason(p, a);
  if (reason)
    return { ...a, validity: "Invalid", validityReason: reason, checkedAt };
  if (!a.url)
    return {
      ...a,
      validity: "Invalid",
      validityReason: "No job link.",
      checkedAt,
    };
  if (!isHttpsJobLink(a.url))
    return {
      ...a,
      validity: "Invalid",
      validityReason: "Application Link is not a valid HTTPS URL.",
      checkedAt,
    };
  try {
    const page = await fetchJobPage(a.url),
      text = pageText(page.text);
    const metadata = postingMetadata(page.text),
      stack =
        a.stack ||
        p.allowedStacks.find((value) =>
          new RegExp(
            "\\b" + value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b",
            "i",
          ).test(text),
        ) ||
        "";
    if (
      [404, 410].includes(page.status) ||
      /this (job|position|posting) (is no longer|has been filled|has expired)|job (is )?no longer available|job not found/i.test(
        text,
      )
    )
      return {
        ...a,
        validity: "Invalid",
        validityReason: "The posting is unavailable or closed.",
        checkedAt,
      };
    const valid =
      page.status === 200 &&
      /apply|job description|responsibilities|qualifications/i.test(text);
    const salary = salaryFromDescription(a.description || text);
    return {
      ...a,
      title:
        a.title === "Untitled job" && metadata.title
          ? metadata.title.slice(0, 500)
          : a.title,
      company:
        a.company === "To review" && metadata.company
          ? metadata.company.slice(0, 500)
          : a.company,
      stack,
      ...(salary && a.salarySource !== "Manual"
        ? {
            salaryText: "",
            salaryMin: salary.min,
            salaryMax: salary.max,
            salaryPeriod: salary.period,
            salarySource: salary.source,
            salaryExplanation: salary.explanation,
          }
        : {}),
      description: a.description || metadata.description || text,
      validity: valid ? "Valid" : "Uncertain",
      validityReason: valid
        ? "Posting responded and contains job/application content. Confirm before applying."
        : "Website blocked access or could not be confirmed; review manually.",
      checkedAt,
    };
  } catch (error) {
    return {
      ...a,
      validity: "Uncertain",
      validityReason: (error as Error).message.slice(0, 500),
      checkedAt,
    };
  }
}
