import { bidSalaryLabel } from "../../../shared/careerSalary";
import { randomUUID } from "node:crypto";
import {
  applicationSchema,
  type CareerApplication,
  type CareerProfile,
} from "../../../shared/career";
import { displayDate, visibleLogHeaders } from "../../../shared/careerWorkbook";

export const logHeaders = [
  "Num",
  "Date",
  "Job Title",
  "Company Name",
  "Application Link",
  "Job Description",
  "Resume Type",
  "Salary",
  "Apply Status",
  "Comment",
  "Resume Link",
  "Cover Letter",
  "Last Run",
  "Error",
  "Status",
  "Workfolio ID",
  "Salary Min",
  "Salary Max",
  "Salary Period",
  "Link Validity",
  "Updated At",
  "Salary Source",
  "Salary Notes",
];
export function applicationRow(
  a: CareerApplication,
  index: number,
  profile?: CareerProfile,
) {
  return [
    index + 1,
    displayDate(a.date),
    a.title,
    a.company,
    a.url,
    a.description,
    a.stack,
    profile
      ? bidSalaryLabel(profile, a)
      : (a.salarySource === "Job description"
          ? "JD: "
          : a.salarySource === "AI estimate"
            ? "Est: "
            : a.salarySource === "Manual"
              ? "Manual: "
              : "") +
        "$" +
        a.salaryMin +
        " - $" +
        a.salaryMax +
        (a.salaryPeriod === "Hourly" ? " /hr" : " /year"),
    a.status,
    a.comment,
    a.resumeUrl,
    a.coverUrl,
    a.lastRunAt
      ? displayDate(new Date(a.lastRunAt).toISOString().slice(0, 10))
      : "",
    a.error,
    a.processingStatus,
    a.id,
    a.salaryMin,
    a.salaryMax,
    a.salaryPeriod,
    a.validity,
    a.updatedAt,
    a.salarySource,
    a.salaryExplanation,
  ];
}
export function serializeTsv(rows: unknown[][], forSpreadsheet = false) {
  return rows
    .map((row) =>
      row
        .map((v) => {
          let text = String(v ?? "");
          if (
            forSpreadsheet &&
            typeof v === "string" &&
            /^\s*[=+@-]/.test(text)
          )
            text = "'" + text;
          return /[\t\n\r"]/.test(text)
            ? '"' + text.replace(/"/g, '""') + '"'
            : text;
        })
        .join("\t"),
    )
    .join("\n");
}
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && (quoted || !cell)) {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === "\t" || c === "\n" || c === "\r")) {
      row.push(cell);
      cell = "";
      if (c !== "\t") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else cell += c;
  }
  if (quoted) throw new Error("Unclosed quoted cell in clipboard data.");
  row.push(cell);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
export const headerKey = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]/g, "");
export function parseBlacklistRows(rows: unknown[][]) {
  if (/global/i.test(String(rows[1]?.[0] || ""))) {
    return {
      globalBlacklist: rows
        .slice(2)
        .map((r) => String(r[0] || "").trim())
        .filter(Boolean),
      blacklist: rows.slice(2).flatMap((r) => [
        ...(r[1]
          ? [
              {
                company: String(r[1]),
                until: "",
                reason: "",
                scope: "profile" as const,
              },
            ]
          : []),
        ...(r[2]
          ? [
              {
                company: String(r[2]),
                until: String(r[5] || ""),
                reason: "",
                scope: "temporary" as const,
              },
            ]
          : []),
      ]),
      allowedStacks: rows
        .slice(2)
        .map((r) => String(r[4] || "").trim())
        .filter(Boolean),
    };
  }

  const legacy = /specific\s*for|for\s*\d+\s*days/i.test(
      String(rows[1]?.[0] || "") + " " + String(rows[1]?.[1] || ""),
    ),
    blocks: { company: string; until: string; reason: string }[] = [];
  let expiry = "";
  if (legacy) {
    const label = String(rows[1]?.[1] || ""),
      days = label.match(/(\d+)\s*-?days/i),
      start = label.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (days && start) {
      const date = new Date(
        Date.UTC(Number(start[3]), Number(start[1]) - 1, Number(start[2])),
      );
      date.setUTCDate(date.getUTCDate() + Number(days[1]));
      expiry = date.toISOString().slice(0, 10);
    }
  }
  for (const row of rows.slice(2)) {
    if (row[0])
      blocks.push({
        company: String(row[0]),
        until: legacy ? "" : String(row[1] || ""),
        reason: legacy ? "Profile blacklist" : String(row[2] || ""),
      });
    if (legacy)
      for (const col of [1, 2])
        if (row[col])
          blocks.push({
            company: String(row[col]),
            until: col === 1 ? expiry : "",
            reason:
              col === 1
                ? "Temporary company restriction"
                : "Temporary name restriction",
          });
  }
  return {
    blacklist: blocks,
    allowedStacks: rows
      .slice(2)
      .map((r) => String(r[4] || "").trim())
      .filter(Boolean),
  };
}
export function importLogRows(
  profileId: string,
  rows: unknown[][],
  existing: CareerApplication[],
  options: { date?: string; excluded?: Set<string> } = {},
): CareerApplication[] {
  if (rows.length > 50000)
    throw new Error("Import at most 50,000 rows at a time.");
  let headerIndex = rows.findIndex((r) =>
    r.some((c) => headerKey(String(c)) === "jobtitle"),
  );
  if (headerIndex < 0) {
    if (rows.every((r) => r.length === 1 && /^https:\/\//.test(String(r[0])))) {
      rows = [
        visibleLogHeaders,
        ...rows.map((r, i) => [
          i + 1,
          options.date || new Date().toLocaleDateString("en-CA"),
          "Untitled job",
          "To review",
          r[0],
        ]),
      ];
    } else rows = [visibleLogHeaders, ...rows];
    headerIndex = 0;
  }
  const headers = rows[headerIndex].map((c) => headerKey(String(c))),
    get = (r: unknown[], name: string) =>
      String(r[headers.indexOf(headerKey(name))] ?? "").trim();
  const importedAt = Date.now();
  const results: CareerApplication[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const title = get(row, "Job Title"),
      company = get(row, "Company Name");
    if (!title || !company) continue;
    const raw = get(row, "Application Link"),
      dateRaw = get(row, "Date");
    if (!raw && !get(row, "Workfolio ID")) continue;
    let date = dateRaw;
    if (options.excluded?.has(raw)) continue;
    if (!date) date = options.date || new Date().toLocaleDateString("en-CA");
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(dateRaw)) {
      const [m, d, y] = dateRaw.split("/");
      date = y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw new Error(
        "Invalid date for " + title + ". Use YYYY-MM-DD or M/D/YYYY.",
      );
    const knownId = get(row, "Workfolio ID"),
      old = existing.find((a) =>
        knownId ? a.id === knownId : a.url === raw && a.date === date && a.title === title,
      ) || (existing.filter(a=>a.url===raw&&a.date===date).length===1?existing.find(a=>a.url===raw&&a.date===date):undefined);
    const status = get(row, "Apply Status"),
      salary = get(row, "Salary"),
      salaryNums =
        salary
          .match(/\$?([\d,.]+)\s*([kK]?)/g)
          ?.map(
            (n) =>
              Number(n.replace(/[$,kK]/g, "")) * (/[kK]/.test(n) ? 1000 : 1),
          ) || [];
    const a = applicationSchema.parse({
      ...old,
      id: old?.id || randomUUID(),
      profileId,
      date,
      title,
      company,
      url: raw,
      description: get(row, "Job Description"),
      stack: get(row, "Resume Type"),
      status: status || "Saved",
      processingStatus: ["Pending", "Processing", "DONE", "Error"].includes(
        get(row, "Status"),
      )
        ? get(row, "Status")
        : old?.processingStatus || "Pending",
      error: get(row, "Error"),
      comment: get(row, "Comment"),
      resumeUrl: get(row, "Resume Link"),
      coverUrl: get(row, "Cover Letter"),
      salaryMin:
        Number(get(row, "Salary Min")) ||
        salaryNums[salaryNums.length >= 4 ? 2 : 0] ||
        0,
      salaryMax:
        Number(get(row, "Salary Max")) ||
        salaryNums[1] ||
        salaryNums[salaryNums.length >= 4 ? 2 : 0] ||
        0,
      salaryPeriod:
        get(row, "Salary Period") ||
        (/hour|\/hr/i.test(salary) ? "Hourly" : "Annual"),
      salarySource:
        get(row, "Salary Source") ||
        (/^JD:/i.test(salary)
          ? "Job description"
          : /^Est:/i.test(salary)
            ? "AI estimate"
            : old?.salarySource || "Manual"),
      salaryExplanation:
        get(row, "Salary Notes") || old?.salaryExplanation || "",
      validity: old?.validity || "Unchecked",
      createdAt: old?.createdAt || importedAt + results.length * 0.001,
      updatedAt: Date.now(),
    });
    if (
      results.some(
        (r) =>
          r.id === a.id ||
          (r.url &&
            r.url === a.url &&
            r.date === a.date &&
            r.title === a.title),
      )
    )
      continue;
    results.push(a);
  }
  return results;
}
