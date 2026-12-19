import { normalizeGenerationStatus } from "../../../shared/career";
import { formatGenerationStatus, parseGenerationStatus } from "../../../shared/careerGeneration";
import { isHttpsJobLink } from "../../../shared/careerRules";
import { salaryRangeLabel } from "../../../shared/careerSalary";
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
    a.salaryText ||
      (profile
        ? salaryRangeLabel(a)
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
          (a.salaryPeriod === "Hourly" ? " /hr" : " /year")),
    a.status,
    a.comment,
    a.resumeUrl,
    a.coverUrl,
    a.lastRunAt
      ? displayDate(new Date(a.lastRunAt).toISOString().slice(0, 10))
      : "",
    a.error,
    a.generationStatus ? formatGenerationStatus(a.generationStatus) : a.processingStatus,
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
                until: String(r[5] || ""),
                reason: "Common temporary blacklist",
                scope: "temporary" as const,
              },
            ]
          : []),
        ...(r[2]
          ? [
              {
                company: String(r[2]),
                until: "",
                reason: "Profile blacklist",
                scope: "profile" as const,
              },
            ]
          : []),
      ]),
      allowedStacks: [
        ...new Set(
          rows.slice(2).flatMap((r) =>
            String(r[4] || "")
              .split(/[,;\n]/)
              .map((v) => v.trim())
              .filter(Boolean),
          ),
        ),
      ],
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
/** Infer copied contiguous Google Sheets columns from their cell values. */
export function inferLogRows(input: unknown[][]): unknown[][] {
  if (!input.length) return input;
  const aliases: Record<string, string> = {
    jobtitle: "Job Title",
    jobtitles: "Job Title",
    title: "Job Title",
    companyname: "Company Name",
    company: "Company Name",
    applicationlink: "Application Link",
    joblink: "Application Link",
    url: "Application Link",
    jobdescription: "Job Description",
    description: "Job Description",
    resumetype: "Resume Type",
    resumerecommendation: "Resume Type",
    applystatus: "Apply Status",
    date: "Date",
    salary: "Salary",
    resumelink: "Resume Link",
    coverletter: "Cover Letter",
    comment: "Comment",
    status: "Status",
    num: "Num",
  };
  if (input[0].filter((v) => aliases[headerKey(String(v))]).length >= 2)
    return [
      input[0].map((v) => aliases[headerKey(String(v))] || v),
      ...input.slice(1),
    ];
  if (input.every((row) => row.length === 1)) return input;
  const votes = new Map<number, number>();
  for (const row of input.slice(0, 30))
    for (let i = 0; i < row.length; i++) {
      const value = String(row[i] ?? "").trim();
      if (
        /^https?:\/\//i.test(value) &&
        !/https?:\/\/(?:drive|docs)\.google\.com/i.test(value)
      ) {
        votes.set(i, (votes.get(i) || 0) + 1);
        break;
      }
    }
  const urlIndex = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (urlIndex === undefined) return input;
  const offset = 4 - urlIndex;
  if (offset < 0 || offset > 4)
    throw new Error(
      "Could not identify the copied columns. Include the header row with your selection.",
    );
  if (urlIndex === 0)
    return [
      visibleLogHeaders,
      ...input.map((row) => ["", "", "Untitled job", "To review", ...row]),
    ];
  return [
    visibleLogHeaders,
    ...input.map((row) => [...Array(offset).fill(""), ...row]),
  ];
}
export function importLogRows(
  profileId: string,
  rows: unknown[][],
  existing: CareerApplication[],
  options: {
    date?: string;
    excluded?: Set<string>;
    allowLarge?: boolean;
    preserveRows?: boolean;
    forceDate?: boolean;
    inferColumns?: boolean;
    sheetTitle?: string;
  } = {},
): CareerApplication[] {
  if (rows.length > 50000 && !options.allowLarge)
    throw new Error("Import at most 50,000 rows at a time.");
  if (options.inferColumns) rows = inferLogRows(rows);
  let headerIndex = rows.findIndex((r) =>
    r.some((c) => headerKey(String(c)) === "jobtitle"),
  );
  if (headerIndex < 0) {
    if (
      rows.every((r) => r.length === 1 && /^https?:\/\//.test(String(r[0])))
    ) {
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
  const existingById = new Map(existing.map((a) => [a.id, a])),
    existingByKey = new Map(
      existing.map((a) => [a.url + "|" + a.date + "|" + a.title, a]),
    ),
    existingByUrlDate = new Map<string, CareerApplication[]>();
  for (const app of existing) {
    const key = app.url + "|" + app.date;
    const group = existingByUrlDate.get(key) || [];
    group.push(app);
    existingByUrlDate.set(key, group);
  }
  const seenIds = new Set<string>(),
    seenKeys = new Set<string>();
  const results: CareerApplication[] = [];
  for (const [offset, row] of rows.slice(headerIndex + 1).entries()) {
    const title =
        get(row, "Job Title") ||
        (get(row, "Application Link") ? "Untitled job" : ""),
      company =
        get(row, "Company Name") ||
        (get(row, "Application Link") ? "To review" : "");
    if (!title || !company) continue;
    const raw = get(row, "Application Link"),
      dateRaw = options.forceDate
        ? options.date || get(row, "Date")
        : get(row, "Date");
    if (!raw && !get(row, "Workfolio ID")) continue;
    let date = dateRaw;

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
      exact = existingByKey.get(raw + "|" + date + "|" + title),
      urlMatches = existingByUrlDate.get(raw + "|" + date);
    let old = knownId
      ? existingById.get(knownId)
      : exact || (urlMatches?.length === 1 ? urlMatches[0] : undefined);
    if (options.preserveRows)
      old =
        urlMatches?.find(
          (a) =>
            !seenIds.has(a.id) &&
            a.url === raw &&
            a.date === date &&
            a.title === title,
        ) || (old && !seenIds.has(old.id) ? old : undefined);
    const status = get(row, "Apply Status"),
      salary = get(row, "Salary"),
      salaryNums =
        salary
          .match(/\$?([\d,.]+)\s*([kK]?)/g)
          ?.map(
            (n) =>
              Number(n.replace(/[$,kK]/g, "")) * (/[kK]/.test(n) ? 1000 : 1),
          ) || [];
    const parsed = applicationSchema.safeParse({
      ...old,
      id: old?.id || randomUUID(),
      profileId,
      date,
      title,
      company,
      url: raw,
      description: get(row, "Job Description"),
      stack: get(row, "Resume Type"),
      status,
      ...(options.excluded?.has(raw) ? { excluded: true } : {}),
      processingStatus: normalizeGenerationStatus(get(row, "Status")),
      generationStatus: parseGenerationStatus(get(row, "Status")),
      error: get(row, "Error"),
      comment: get(row, "Comment"),
      resumeUrl: get(row, "Resume Link"),
      coverUrl: get(row, "Cover Letter"),
      salaryText: salary,
      salaryCurrency: /\b([A-Z]{3})\s*\d/.exec(salary)?.[1] || (salary.includes("\u20ac")?"EUR":salary.includes("\u00a3")?"GBP":salary.includes("$")?"USD":old?.salaryCurrency||"USD"),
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
      validity:
        raw && !isHttpsJobLink(raw)
          ? "Invalid"
          : old?.validityReason.startsWith("Application Link is not a valid")
            ? "Unchecked"
            : old?.validity || "Unchecked",
      validityReason:
        raw && !isHttpsJobLink(raw)
          ? "Application Link is not a valid HTTP or HTTPS URL" +
            (options.sheetTitle
              ? " (" +
                options.sheetTitle +
                " row " +
                (headerIndex + offset + 2) +
                ")"
              : "") +
            "."
          : old?.validityReason.startsWith("Application Link is not a valid")
            ? ""
            : old?.validityReason || "",
      createdAt: old?.createdAt || importedAt + results.length * 0.001,
      updatedAt: Date.now(),
    });
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => issue.path.join(".") + ": " + issue.message)
        .join("; ");
      throw new Error(
        (options.sheetTitle ? options.sheetTitle + " " : "") +
          "row " +
          (headerIndex + offset + 2) +
          " (" +
          title +
          " at " +
          company +
          "): " +
          details,
      );
    }
    const a = parsed.data;
    const identity = a.url + "|" + a.date + "|" + a.title;
    if (
      seenIds.has(a.id) ||
      (!options.preserveRows && a.url && seenKeys.has(identity))
    )
      continue;
    seenIds.add(a.id);
    seenKeys.add(identity);
    results.push(a);
  }
  return results;
}
