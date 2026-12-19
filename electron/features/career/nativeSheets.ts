import { readSheetTab, type SheetTabResult } from "./readSheetTab";
import { uniqueCompanies } from "../../../shared/careerCompanies";
import { configuredInfoRows, getProfileFields, normalizeInfoLabel } from "../../../shared/careerProfileFields";
import type { CareerProfile, PrivateProfile } from "../../../shared/career";
import { birthdayForSheet, ssnLastFour } from "../../../shared/careerIdentity";
import type {
  CareerApplication,
  CareerImportMatch,
  NativeSheetSummary,
} from "../../../shared/career";
import type { CareerRepository } from "./repository";
import type { CareerGoogle } from "./google";
import { resolveWorkbookTabs, quotedTab, workbookTabs } from "./sheetTabs";
import { importSheetTables } from "./sheetData";
import { importLogRows, applicationRow, headerKey } from "./tabular";
import { isHttpsJobLink, normalizedJobUrl } from "../../../shared/careerRules";
import { formatGenerationStatus, hasGenerationResult } from "../../../shared/careerGeneration";
import {
  visibleLogHeaders,
  profileToday,
  displayDate,
} from "../../../shared/careerWorkbook";
import { CareerSheetCache } from "./sheetCache";
import { searchSheetPositions } from "./sheetSearch";
import { interviewResumeText } from "./reminderData";
import { generatedPathKey, removeGeneratedFiles } from "./localOutput";
const base = "https://sheets.googleapis.com/v4/spreadsheets/";
const columnIndex = (name: string) =>
  [...name].reduce(
    (value, letter) => value * 26 + letter.charCodeAt(0) - 64,
    0,
  ) - 1;
const columnName = (index: number) => {
  let result = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26))
    result = String.fromCharCode(65 + ((value - 1) % 26)) + result;
  return result;
};
const strings = (rows: unknown[][]) =>
  rows.map((row) => Array.from(row, (value) => String(value ?? "")));
const equal = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");
const sameChoice = (a: unknown, b: unknown) =>
  String(a ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase() ===
  String(b ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
export function linkDate(raw: string) {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  return parts
    ? parts[3] +
        "-" +
        parts[1].padStart(2, "0") +
        "-" +
        parts[2].padStart(2, "0")
    : /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())
      ? raw.trim()
      : "";
}
export function threeMonthCutoff(today: string, months = 3) {
  const [year, month, day] = today.split("-").map(Number),
    target = new Date(Date.UTC(year, month - 1 - months, 1)),
    last = new Date(
      Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
    ).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}
type Context = {
  metadata: any;
  names: Record<string, string>;
  revision: string;
  editor?: boolean;
  contentTabs?: Set<string>;
};
type Binding = { id: string; row: number; tab: string; values: string[] };
export class CareerSheetIdentityError extends Error {
  readonly code = "SHEET_JOB_IDENTITY";
  constructor(
    readonly applicationId: string,
    message: string,
  ) {
    super(message);
  }
}
const groups = (indices: number[]) => {
  const result: { start: number; end: number }[] = [];
  for (const index of [...new Set(indices)].sort((a, b) => a - b)) {
    const last = result[result.length - 1];
    if (last && last.end === index) last.end++;
    else result.push({ start: index, end: index + 1 });
  }
  return result;
};
/** Sheet-only sequence numbers; separators and unrelated dates stay untouched. */
const renumberRequests = (
  rows: string[][],
  dates: Set<string>,
  sheetId: number,
) => {
  const counts = new Map<string, number>(),
    changes: { row: number; number: number }[] = [];
  let section = "";
  rows.forEach((row, index) => {
    const date =
      linkDate(row[1] || "") || (!row[4] ? linkDate(row[2] || "") : "");
    if (date) section = date;
    const jobDate = row[1] ? linkDate(row[1]) : section;
    if (!row[4] || !dates.has(jobDate)) return;
    const number = (counts.get(jobDate) || 0) + 1;
    counts.set(jobDate, number);
    if (String(row[0] || "") !== String(number))
      changes.push({ row: index, number });
  });
  const byRow = new Map(changes.map((change) => [change.row, change.number]));
  return groups(changes.map((change) => change.row)).flatMap((group) => {
    const requests: unknown[] = [];
    for (let at = group.start; at < group.end; at += 512)
      requests.push({
        updateCells: {
          start: { sheetId, rowIndex: at, columnIndex: 0 },
          rows: Array.from(
            { length: Math.min(group.end, at + 512) - at },
            (_, index) => ({
              values: [
                { userEnteredValue: { numberValue: byRow.get(at + index)! } },
              ],
            }),
          ),
          fields: "userEnteredValue",
        },
      });
    return requests;
  });
};

/** Existing native Sheets remain authoritative; bounded downloads are persisted by revision. */
export class NativeCareerSheets {
  private cache: CareerSheetCache;
  private duplicateImports = new Map<string, CareerImportMatch[]>();
  private overviews = new Map<string, { sheet: string; rows: string[][] }>();
  importDuplicates(id: string) {
    return this.duplicateImports.get(id) || [];
  }
  private contexts = new Map<string, Context>();
  private wrappedStatusColumns = new Set<string>();
  private readSizes = new Map<string, number>();
  private loading = new Map<
    string,
    { tab: string; rows: number; total: number }
  >();
  constructor(
    private repo: CareerRepository,
    private google: CareerGoogle,
    private options: {
      now?: () => Date;
      chunkRows?: number;
      report?: (message: string) => void | Promise<void>;
      debug?: (message: string) => void;
      infoSynced?: (profile: string, count: number) => void;
    } = {},
  ) {
    this.cache = new CareerSheetCache(repo);
  }
  private trace(id: string, message: string) {
    try {
      this.options.debug?.(`[Sheets sync / ${id}] ${message}`);
    } catch {
      /* Diagnostics only. */
    }
  }
  async cleanGeneratedFiles(id: string) {
    const pending = this.repo.pendingGeneratedFiles(id);
    const files = Object.entries(pending);
    if (!files.length) return;
    const retained = new Set(this.repo.referencedGeneratedPaths().map(generatedPathKey));
    let failed = 0;
    for (const [pdf, folder] of files) {
      try {
        if (!retained.has(generatedPathKey(pdf))) await removeGeneratedFiles(folder, pdf);
        delete pending[pdf];
      } catch (error) {
        failed++;
        this.trace(id, "Generated file cleanup: " + (error as Error).message);
      }
    }
    this.repo.savePendingGeneratedFiles(id, pending);
    if (failed)
      try {
        await this.options.report?.(`Could not clean up ${failed} generated document(s) for ${this.repo.profile(id).label}. Workfolio will retry cleanup on startup or the next document removal.`);
      } catch {
        // File cleanup is already recorded for retry.
      }
  }
  private supersededDocumentRows(
    id: string,
    affected: CareerApplication[],
    current: CareerApplication[],
  ) {
    const key = (app: CareerApplication) => JSON.stringify([
      app.date, app.title.trim(), app.company.trim(), normalizedJobUrl(app.url),
    ]);
    const affectedIds = new Set(affected.map(app => app.id));
    const currentIds = new Set(current.map(app => app.id));
    const retained = new Set(current.filter(app => !affectedIds.has(app.id)).map(key));
    const cleared = new Set(affected.map(key).filter(identity => !retained.has(identity)));
    if (!cleared.size) return [];
    // Reimporting a job can assign a new ID. Its former ID can still own the generated files.
    return this.repo.applications(id, true).filter(app =>
      !affectedIds.has(app.id) && !currentIds.has(app.id) && cleared.has(key(app)),
    );
  }
  private sheet(id: string) {
    return this.repo.profile(id).sheetId;
  }
  private url(id: string) {
    const sheet = this.sheet(id);
    if (!sheet) throw new Error("Link this profile to a Google Sheet first.");
    return base + sheet;
  }
  summary(id: string): NativeSheetSummary | undefined {
    const row = this.repo.db.connection
      .prepare("SELECT data FROM career_settings WHERE key=?")
      .get("native-sheet:" + id);
    const progress = this.loading.get(id);
    if (!row && !progress) return undefined;
    const { rowValues, loading, ...summary } = row
      ? JSON.parse(String(row.data))
      : {
          titles: this.contexts.get(id)?.names || {},
          overview: [],
          applicationIds: [],
          redCount: 0,
          commonDiffers: false,
          loadedAt: 0,
        };
    const overview = this.overviews.get(id);
    return {
      ...summary,
      overview: overview?.sheet === this.sheet(id) ? overview.rows : [],
      ...(progress ? { loading: progress } : {}),
    };
  }
  private store(id: string, summary: NativeSheetSummary) {
    this.overviews.set(id, { sheet: this.sheet(id), rows: summary.overview });
    this.repo.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run("native-sheet:" + id, JSON.stringify({ ...summary, overview: [] }));
  }
  applications(id: string, omitDescription = false, date?: string, selected?: string[]) {
    const summary = this.summary(id);
    if (
      !summary ||
      (summary.sourceSheetId && summary.sourceSheetId !== this.sheet(id))
    )
      return [];
    const selectedIds = selected && new Set(selected);
    const ids = selectedIds ? summary.applicationIds.filter(key => selectedIds.has(key)) : summary.applicationIds;
    return this.repo
      .applications(id, omitDescription, date, ids)
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          Number(a.archived) - Number(b.archived) ||
          a.sheetRow - b.sheetRow,
      );
  }
  otherDateJobs(id: string, date: string) {
    const summary = this.summary(id);
    if (!summary || (summary.sourceSheetId && summary.sourceSheetId !== this.sheet(id))) return [];
    // Duplicate/company rules span dates. Read their small inputs from the index
    // without opening unrelated application records (which contain the full JD).
    const rows = this.repo.db.connection.prepare(
      `SELECT id,json_extract(data,'$.title') AS title,json_extract(data,'$.company') AS company,
              json_extract(data,'$.url') AS url,json_extract(data,'$.createdAt') AS createdAt,
              json_extract(data,'$.stack') AS stack,json_extract(data,'$.excluded') AS excluded
       FROM career_applications INDEXED BY career_application_date WHERE profile_id=? AND json_extract(data,'$.date') IS NOT ?
       AND id IN (SELECT value FROM json_each(?))`
    ).all(id, date, JSON.stringify(summary.applicationIds));
    return rows.map(row => ({
      id: String(row.id), profileId: id, title: String(row.title ?? ""), company: String(row.company ?? ""),
      url: String(row.url ?? ""), createdAt: Number(row.createdAt), stack: String(row.stack ?? ""), excluded: !!row.excluded,
    }));
  }
  async tabs(id: string, includeNamedRanges = false, readLinkHeaders = true, dateIndexRevision?: string) {
    this.trace(id, "loading workbook tab metadata");
    const metadata = await this.google.request(
        id,
        this.url(id) +
          "?fields=sheets.properties,properties(locale,spreadsheetTheme.themeColors)" +
          (includeNamedRanges ? ",namedRanges(namedRangeId,name,range)" : ""),
      ),
      names = resolveWorkbookTabs(metadata),
      missing = workbookTabs.filter((tab) => !names[tab]);
    if (missing.length)
      throw new Error(
        "The linked Google Sheet is missing " +
          missing.join(", ") +
          ". Expected Overview, Blacklist, Links and Info. Profile-prefixed names are supported.",
      );
    const context: Context = { metadata, names, revision: "" };
    this.contexts.set(id, context);
    if (!readLinkHeaders) return context;
    context.contentTabs = new Set<string>();
    const titles = [names.Links, names["Links - old"]].filter(Boolean);
    const params = new URLSearchParams({ fields: "valueRanges(values)" });
    for (const title of titles) params.append("ranges", quotedTab(title) + "!A1:Q1");
    // A live date refresh needs both headers and date indexes. Fetch the first
    // missing index page for each Links tab in the same Google request.
    const headerQuery = params.toString();
    const indexes: {title: string; end: number}[] = [];
    if (dateIndexRevision) for (const title of titles) {
      const end = Math.min(this.property(id, title)?.gridProperties?.rowCount || 1000, 20000);
      if (this.cache.get(id, this.sheet(id), title, "values:B:B", 1, end, dateIndexRevision) !== undefined) continue;
      indexes.push({title, end});
      params.append("ranges", quotedTab(title) + "!B1:B" + end);
    }
    let headers;
    try {
      headers = await this.google.request(id, this.url(id) + "/values:batchGet?" + params);
    } catch (error) {
      if (!indexes.length || !/API response exceeds/.test((error as Error).message)) throw error;
      // The existing bounded range reader splits oversized index pages.
      headers = await this.google.request(id, this.url(id) + "/values:batchGet?" + headerQuery);
    }
    for (const [i, page] of indexes.entries()) {
      const result = headers.valueRanges?.[titles.length + i];
      if (result) this.cache.put(id, this.sheet(id), page.title, "values:B:B", 1, page.end, dateIndexRevision!, strings(result.values || []));
    }
    for (const [i, title] of titles.entries()) {
      const header = strings(headers.valueRanges?.[i]?.values || [])[0] || [];
      if (header.some(cell => ["resumecontent", "coverlettercontent"].includes(headerKey(cell))) &&
          !(headerKey(header[12] || "") === "resumecontent" && headerKey(header[13] || "") === "coverlettercontent"))
        throw new Error("Place Resume Content and CoverLetter Content in columns M and N, after Cover Letter, then refresh.");
      if (headerKey(header[12] || "") === "resumecontent" && headerKey(header[13] || "") === "coverlettercontent")
        context.contentTabs.add(title);
    }
    this.trace(
      id,
      `metadata ready: ${Object.entries(names)
        .map(([kind, title]) => `${kind}=${title}`)
        .join(", ")}`,
    );
    return context;
  }
  private async version(id: string) {
    try {
      const data = await this.google.request(
        id,
        "https://www.googleapis.com/drive/v3/files/" +
          this.sheet(id) +
          "?supportsAllDrives=true&fields=version,modifiedTime",
      );
      return String(data.version || data.modifiedTime || "");
    } catch {
      return "";
    }
  }
  private context(id: string) {
    const context = this.contexts.get(id);
    if (!context) throw new Error("Read the Google Sheet before editing.");
    return context;
  }
  private property(id: string, title: string) {
    return this.context(id).metadata.sheets.find(
      (s: any) => s.properties.title === title,
    )?.properties;
  }
  private hasContent(id: string, title: string) {
    return !!this.context(id).contentTabs?.has(title);
  }
  // Keep the app's existing 15-column model while Sheets stores contents in M:N
  // and moves Last Run, Error and Status to O:Q.
  private physicalColumn(id: string, title: string, column: number) {
    return column >= 12 && this.hasContent(id, title) ? column + 2 : column;
  }
  private logicalRow(id: string, title: string, row: string[]) {
    return this.hasContent(id, title) ? [...row.slice(0, 12), ...row.slice(14)] : row;
  }
  private physicalRow(id: string, title: string, row: unknown[]) {
    return this.hasContent(id, title) ? [...row.slice(0, 12), "", "", ...row.slice(12)] : row;
  }
  private async ensureContentColumns(id: string) {
    const context = this.context(id);
    for (const title of [context.names.Links, context.names["Links - old"]].filter(Boolean)) {
      if (this.hasContent(id, title)) continue;
      const property = this.property(id, title);
      const current = await this.google.request(id, this.url(id) + "/values/" + encodeURIComponent(quotedTab(title) + "!A1:O1"));
      const empty = !(current.values || []).some((row: unknown[]) => row.some(Boolean));
      const headers = empty ? [...visibleLogHeaders.slice(0, 12), "Resume Content", "CoverLetter Content", ...visibleLogHeaders.slice(12)] : ["Resume Content", "CoverLetter Content"];
      await this.google.request(id, this.url(id) + ":batchUpdate", "POST", { requests: [
        { insertDimension: { range: { sheetId: property.sheetId, dimension: "COLUMNS", startIndex: 12, endIndex: 14 }, inheritFromBefore: true } },
        { updateCells: { start: { sheetId: property.sheetId, rowIndex: 0, columnIndex: empty ? 0 : 12 }, rows: [{ values: headers.map(stringValue => ({ userEnteredValue: { stringValue } })) }], fields: "userEnteredValue" } },
      ] }, false);
      context.contentTabs!.add(title);
      property.gridProperties.columnCount += 2;
      this.cache.invalidate(id, this.sheet(id), [title]);
    }
  }
  private progress(id: string, title: string, rows: number, total: number) {
    if (this.context(id).editor) return;
    this.loading.set(id, { tab: title, rows, total });
  }
  private async range(
    id: string,
    title: string,
    start: number,
    end: number,
    first = "A",
    last = "O",
    render = "FORMATTED_VALUE",
  ): Promise<string[][]> {
    const key = id + "|" + title + "|" + first + last + "|" + render,
      learned = this.readSizes.get(key);
    if (learned && end - start + 1 > learned) {
      this.trace(
        id,
        `${title}!${first}${start}:${last}${end}: using learned response limit of ${learned} rows`,
      );
      const all: string[][] = [];
      for (let at = start; at <= end; at += learned) {
        const lastRow = Math.min(end, at + learned - 1),
          rows = await this.range(id, title, at, lastRow, first, last, render);
        for (let i = 0; i < lastRow - at + 1; i++) all.push(rows[i] || []);
      }
      return all;
    }
    try {
      const extended = this.hasContent(id, title) && columnIndex(last) <= 14;
      if (extended && columnIndex(first) < 12 && columnIndex(last) >= 12) {
        const tab = quotedTab(title) + "!";
        const [left, right] = await this.applicationRanges(id, [
          tab + first + start + ":L" + end,
          tab + "O" + start + ":" + columnName(this.physicalColumn(id, title, columnIndex(last))) + end,
        ], render);
        const width = 12 - columnIndex(first);
        return Array.from({length: Math.max(left.length, right.length)}, (_, i) =>
          right[i]?.length ? [...Array.from({length: width}, (_, k) => left[i]?.[k] || ""), ...right[i]] : left[i] || []);
      }
      const result = await this.google.request(
        id,
        this.url(id) +
          "/values/" +
          encodeURIComponent(
            quotedTab(title) + "!" + (extended ? columnName(this.physicalColumn(id, title, columnIndex(first))) : first) + start + ":" + (extended ? columnName(this.physicalColumn(id, title, columnIndex(last))) : last) + end,
          ) +
          "?valueRenderOption=" +
          render,
      );
      const rows = strings(result.values || []);
      return extended ? rows.map(row => Array.from({ length: columnIndex(last) - columnIndex(first) + 1 }, (_, i) => row[this.physicalColumn(id, title, columnIndex(first) + i) - this.physicalColumn(id, title, columnIndex(first))] || "")) : rows;
    } catch (error) {
      this.trace(
        id,
        `${title}!${first}${start}:${last}${end}: read failed (${(error as Error).message}); ${/API response exceeds/.test((error as Error).message) ? "splitting oversized range" : "propagating error"}`,
      );
      if (
        /API response exceeds/.test((error as Error).message) &&
        end > start
      ) {
        this.trace(
          id,
          `${title}: value rows ${start}-${end} exceed response limit; splitting range`,
        );
        this.readSizes.set(key, Math.max(1, Math.floor((end - start + 1) / 2)));
        const middle = Math.floor((start + end) / 2),
          left = await this.range(
            id,
            title,
            start,
            middle,
            first,
            last,
            render,
          );
        while (left.length < middle - start + 1) left.push([]);
        return left.concat(
          await this.range(id, title, middle + 1, end, first, last, render),
        );
      }
      if (
        /API response exceeds/.test((error as Error).message) &&
        columnIndex(first) < columnIndex(last)
      ) {
        const middle = columnName(
          Math.floor((columnIndex(first) + columnIndex(last)) / 2),
        );
        const left = await this.range(
            id,
            title,
            start,
            end,
            first,
            middle,
            render,
          ),
          right = await this.range(
            id,
            title,
            start,
            end,
            columnName(columnIndex(middle) + 1),
            last,
            render,
          );
        const width = columnIndex(middle) - columnIndex(first) + 1;
        return Array.from({ length: end - start + 1 }, (_, index) => {
          const row = left[index] || [];
          while (row.length < width) row.push("");
          return row.concat(right[index] || []);
        });
      }
      throw error;
    }
  }
  private async bound(id: string, title: string) {
    const context = this.context(id),
      count = this.property(id, title)?.gridProperties?.rowCount || 1000,
      key = "bounds";
    const cached = this.cache.get(
      id,
      this.sheet(id),
      title,
      key,
      1,
      count,
      context.revision,
    );
    if (typeof cached === "number") {
      this.trace(id, `${title}: used-row bound cache HIT (${cached} rows)`);
      return cached;
    }
    this.trace(
      id,
      `${title}: used-row bound cache MISS; scanning A:E over ${count} grid rows`,
    );
    let last = 1;
    for (let start = 1; start <= count; start += 4000) {
      const end = Math.min(count, start + 3999),
        rows = await this.range(id, title, start, end, "A", "E");
      for (let i = rows.length - 1; i >= 0; i--)
        if (rows[i].some((cell) => cell !== "")) {
          last = start + i;
          break;
        }
      this.progress(id, title, Math.min(start + 3999, count), count);
    }
    this.cache.put(
      id,
      this.sheet(id),
      title,
      key,
      1,
      count,
      context.revision,
      last,
    );
    return last;
  }
  private async values(id: string, title: string, columns = "A:O") {
    const context = this.context(id),
      [first, last] = columns.split(":"),
      isLinks =
        title === context.names.Links || title === context.names["Links - old"];
    const count = isLinks
        ? await this.bound(id, title)
        : this.property(id, title)?.gridProperties?.rowCount || 1000,
      size = isLinks ? this.options.chunkRows || 128 : 512,
      all: string[][] = [];
    for (let start = 1; start <= count; start += size) {
      const end = Math.min(count, start + size - 1),
        kind = "values:" + columns,
        cached =
          title === context.names.Overview
            ? undefined
            : this.cache.get(
                id,
                this.sheet(id),
                title,
                kind,
                start,
                end,
                context.revision,
              );
      const rows =
        cached === undefined
          ? await this.range(id, title, start, end, first, last)
          : (cached as string[][]);
      this.trace(
        id,
        `${title}!${first}${start}:${last}${end}: values cache ${cached === undefined ? "MISS, downloaded" : "HIT"}; ${rows.length} rows`,
      );
      if (cached === undefined && title !== context.names.Overview)
        this.cache.put(
          id,
          this.sheet(id),
          title,
          kind,
          start,
          end,
          context.revision,
          rows,
        );
      for (let i = 0; i < end - start + 1; i++) all.push(rows[i] || []);
      this.progress(id, title, end, count);
    }
    while (all.length && !all[all.length - 1].some((cell) => cell !== ""))
      all.pop();
    if (title === context.names.Blacklist && columns === "A:F")
      this.cache.saveEditor(id, this.sheet(id), "Blacklist", all);
    if (title === context.names.Info && columns === "A:B")
      this.cache.saveEditor(id, this.sheet(id), "Info", all);
    return all;
  }
  private header(rows: string[][]) {
    const index = rows.findIndex((row) =>
      row.some((cell) => headerKey(cell) === "jobtitle"),
    );
    if (index < 0)
      throw new Error(
        "Links must contain its header row. No data was changed.",
      );
    for (const name of ["date", "jobtitle", "companyname", "applicationlink"])
      if (!rows[index].some((cell) => headerKey(cell) === name))
        throw new Error("Links is missing a required column: " + name);
    if (headerKey(rows[index][4] || "") !== "applicationlink")
      throw new Error("Links must use A:O, with Application Link in E.");
    return index;
  }
  private async redBlock(
    id: string,
    title: string,
    start: number,
    end: number,
    resolved?: Map<number, Map<number, string>>,
    spans?: { start: number; end: number }[],
    identityValues?: Map<number, string[]>,
  ): Promise<number[]> {
    try {
      const ranges = (spans || [{ start, end }]).flatMap((span) => [
        quotedTab(title) + "!A" + span.start + ":E" + span.end,
        quotedTab(title) + "!K" + span.start + ":L" + span.end,
      ]);
      const result = await this.google.request(
        id,
        this.url(id) +
          "?includeGridData=true&ranges=" +
          ranges.map((range) => encodeURIComponent(range)).join("&ranges=") +
          `&fields=sheets.data(startRow,startColumn,rowData.values(${identityValues ? "formattedValue," : ""}hyperlink,userEnteredValue.formulaValue,textFormatRuns.format,effectiveFormat(backgroundColor,backgroundColorStyle,textFormat(strikethrough,foregroundColor,foregroundColorStyle))))`,
      );
      const red: number[] = [];
      const links = resolved || new Map<number, Map<number, string>>();
      for (const sheet of result.sheets || [])
        for (const block of sheet.data || [])
          for (const [index, row] of (block.rowData || []).entries()) {
            for (const [column, cell] of (row.values || []).entries()) {
              const at = (block.startColumn ?? 0) + column;
              if (identityValues && at >= 1 && at <= 4) {
                const sheetRow = (block.startRow ?? start - 1) + index + 1;
                const values = identityValues.get(sheetRow) || [];
                values[at - 1] = cell.formattedValue || "";
                identityValues.set(sheetRow, values);
              }
              if (![4, 10, 11].includes(at)) continue;
              const target =
                cell.hyperlink ||
                cell.textFormatRuns?.find((run: any) => run.format?.link?.uri)
                  ?.format.link.uri ||
                /^=HYPERLINK\(\s*"([^"]+)"/i.exec(
                  cell.userEnteredValue?.formulaValue || "",
                )?.[1];
              if (target && /^https?:\/\//i.test(target)) {
                const row = (block.startRow ?? start - 1) + index + 1;
                const cells = links.get(row) || new Map<number, string>();
                cells.set(at, target);
                links.set(row, cells);
              }
            }
            const theme =
              this.context(id).metadata.properties?.spreadsheetTheme
                ?.themeColors || [];
            const rgb = (style: any): any =>
              style?.rgbColor ||
              theme.find((entry: any) => entry.colorType === style?.themeColor)
                ?.color?.rgbColor;
            const redColor = (color: any) => {
              if (!color) return false;
              const r = color.red || 0,
                g = color.green || 0,
                b = color.blue || 0;
              return (
                r >= 0.35 &&
                r - g >= 0.08 &&
                r - b >= 0.06 &&
                g <= b + (r - b) * 0.4
              );
            };
            const markedFormat = (format: any) =>
              !!format?.strikethrough ||
              redColor(format?.foregroundColor) ||
              redColor(rgb(format?.foregroundColorStyle));
            const marked = (row.values || []).some(
              (cell: any, column: number) => {
                // Job identity cells A:E; colored resume/status chips aren't removal markers.
                if ((block.startColumn ?? 0) + column > 4) return false;
                const format = cell.effectiveFormat;
                return (
                  redColor(format?.backgroundColor) ||
                  redColor(rgb(format?.backgroundColorStyle)) ||
                  markedFormat(format?.textFormat) ||
                  cell.textFormatRuns?.some((run: any) =>
                    markedFormat(run.format),
                  )
                );
              },
            );
            if (marked) red.push((block.startRow ?? start - 1) + index + 1);
          }
      if (!resolved) this.cache.patchLinks(id, this.sheet(id), title, links);
      return red;
    } catch (error) {
      if (
        /API response exceeds/.test((error as Error).message) &&
        spans &&
        spans.length > 1
      ) {
        const middle = Math.floor(spans.length / 2);
        const left = spans.slice(0, middle),
          right = spans.slice(middle);
        return (
          await this.redBlock(
            id,
            title,
            left[0].start,
            left.at(-1)!.end,
            resolved,
            left,
            identityValues,
          )
        ).concat(
          await this.redBlock(
            id,
            title,
            right[0].start,
            right.at(-1)!.end,
            resolved,
            right,
            identityValues,
          ),
        );
      }
      if (
        /API response exceeds/.test((error as Error).message) &&
        end > start
      ) {
        const middle = Math.floor((start + end) / 2);
        return (
          await this.redBlock(
            id,
            title,
            start,
            middle,
            resolved,
            undefined,
            identityValues,
          )
        ).concat(
          await this.redBlock(
            id,
            title,
            middle + 1,
            end,
            resolved,
            undefined,
            identityValues,
          ),
        );
      }
      throw error;
    }
  }
  private async redRows(
    id: string,
    title: string,
    count: number,
    fresh = false,
  ) {
    const context = this.context(id),
      red = new Set<number>();
    for (let start = 1; start <= count; start += 1024) {
      const end = Math.min(count, start + 1023),
        cached = fresh
          ? undefined
          : this.cache.get(
              id,
              this.sheet(id),
              title,
              "red:v2",
              start,
              end,
              context.revision,
            ),
        rows =
          cached === undefined
            ? await this.redBlock(id, title, start, end)
            : (cached as number[]);
      this.trace(
        id,
        `${title}!A${start}:E${end},K${start}:L${end}: formatting cache ${cached === undefined ? "MISS" : "HIT"}; ${rows.length} red markers`,
      );
      if (cached === undefined)
        this.cache.put(
          id,
          this.sheet(id),
          title,
          "red:v2",
          start,
          end,
          context.revision,
          rows,
        );
      for (const row of rows) red.add(row);
    }
    return red;
  }
  private archiveCutoff(id: string) {
    const row = this.repo.db.connection.prepare("SELECT data FROM career_settings WHERE key='workspace:preferences'").get();
    const months = row ? JSON.parse(String(row.data)).archiveMonths : undefined;
    return threeMonthCutoff(this.today(id), Number.isInteger(months) && months >= 1 && months <= 120 ? months : 3);
  }
  private today(id: string) {
    return this.options.now
      ? this.options.now().toISOString().slice(0, 10)
      : profileToday(this.repo.profile(id));
  }
  private async ensureArchive(id: string, headerIndex: number) {
    const context = this.context(id);
    if (context.names["Links - old"]) return;
    const source = this.property(id, context.names.Links),
      title = context.names.Links.replace(/(?:Links|Logs)$/i, "Links - old"),
      sheetId =
        Math.max(
          -1,
          ...context.metadata.sheets.map((s: any) => s.properties.sheetId),
        ) + 1;
    await this.google.request(
      id,
      this.url(id) + ":batchUpdate",
      "POST",
      {
        requests: [
          {
            addSheet: {
              properties: {
                sheetId,
                title,
                gridProperties: {
                  rowCount: 1000,
                  columnCount: Math.max(
                    15,
                    source.gridProperties?.columnCount || 15,
                  ),
                },
              },
            },
          },
          {
            copyPaste: {
              source: {
                sheetId: source.sheetId,
                startRowIndex: headerIndex,
                endRowIndex: headerIndex + 1,
                startColumnIndex: 0,
                endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
              },
              destination: {
                sheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
              },
              pasteType: "PASTE_NORMAL",
            },
          },
        ],
      },
      false,
    );
    await this.tabs(id);
    this.context(id).revision = await this.version(id);
  }
  /** A successful Sheets write is authoritative; finish locally without another cloud round trip. */
  private changedLocally(id: string, titles: string[]) {
    this.cache.invalidate(id, this.sheet(id), titles);
    this.context(id).revision = "";
    const summary = this.summary(id);
    if (summary)
      this.store(id, {
        ...summary,
        revision: undefined,
        dateRevisions: {},
        tabRevisions: {},
        loadedAt: Date.now(),
      });
  }
  private async changed(
    id: string,
    oldRevision: string,
    invalidate: string[] = [],
  ) {
    const context = this.context(id);
    this.cache.invalidate(id, this.sheet(id), invalidate);
    const revision = await this.version(id);
    this.cache.retag(id, this.sheet(id), oldRevision, revision);
    context.revision = revision;
    const summary = this.summary(id);
    if (summary)
      this.store(id, {
        ...summary,
        revision:
          summary.revision === oldRevision ? revision : summary.revision,
        loadedAt: Date.now(),
        dateRevisions: Object.fromEntries(
          Object.entries(summary.dateRevisions || {}).map(([date, rev]) => [
            date,
            rev === oldRevision ? revision : rev,
          ]),
        ),
        tabRevisions: Object.fromEntries(
          Object.entries(summary.tabRevisions || {}).map(([tab, rev]) => [
            tab,
            rev === oldRevision ? revision : rev,
          ]),
        ),
        loading: undefined,
      });
  }
  private async archive(
    id: string,
    current: string[][],
    old: string[][],
    cutoff: string,
  ) {
    const context = this.context(id),
      header = this.header(current),
      indices: number[] = [];
    for (let index = header + 1; index < current.length; index++) {
      const row = current[index],
        date =
          linkDate(row[1] || "") || (!row[4] ? linkDate(row[2] || "") : "");
      if (date && date < cutoff) indices.push(index);
    }
    if (!indices.length) return false;
    const source = this.property(id, context.names.Links),
      target = this.property(id, context.names["Links - old"]);
    const revision = await this.version(id);
    if (context.revision && revision !== context.revision)
      throw new Error(
        "Google Sheet changed while loading. Read it again before archiving.",
      );
    // Each batch copies first, then deletes, atomically. No ambiguous POST retries.
    const ranges = groups(indices),
      limit = 250;
    const chosen = ranges.slice(0, limit),
      total = chosen.reduce((sum, r) => sum + r.end - r.start, 0),
      requests: any[] = [];
    let destination = old.length;
    if (destination + total > (target.gridProperties?.rowCount || 0))
      requests.push({
        appendDimension: {
          sheetId: target.sheetId,
          dimension: "ROWS",
          length: destination + total - (target.gridProperties?.rowCount || 0),
        },
      });
    for (const range of chosen) {
      const height = range.end - range.start;
      requests.push({
        copyPaste: {
          source: {
            sheetId: source.sheetId,
            startRowIndex: range.start,
            endRowIndex: range.end,
            startColumnIndex: 0,
            endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
          },
          destination: {
            sheetId: target.sheetId,
            startRowIndex: destination,
            endRowIndex: destination + height,
            startColumnIndex: 0,
            endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
          },
          pasteType: "PASTE_NORMAL",
        },
      });
      destination += height;
    }
    for (const range of [...chosen].reverse())
      requests.push({
        deleteDimension: {
          range: {
            sheetId: source.sheetId,
            dimension: "ROWS",
            startIndex: range.start,
            endIndex: range.end,
          },
        },
      });
    await this.google.request(
      id,
      this.url(id) + ":batchUpdate",
      "POST",
      { requests },
      false,
    );
    await this.changed(id, context.revision, [
      context.names.Links,
      context.names["Links - old"],
      context.names.Overview,
    ]);
    return true;
  }
  async pull(
    id: string,
    force = false,
    linksOnly = false,
  ): Promise<NativeSheetSummary> {
    const began = performance.now();
    this.trace(id, `FULL SYNC START; force=${force}; linksOnly=${linksOnly}`);
    let context = await this.tabs(id);
    if (context.contentTabs?.size) await this.ensureContentColumns(id);
    context.revision = await this.version(id);
    const metadataDone = performance.now();
    if (force)
      this.cache.invalidate(
        id,
        this.sheet(id),
        linksOnly
          ? [context.names.Links, context.names["Links - old"]]
          : Object.values(context.names),
      );
    try {
      let current = await this.values(id, context.names.Links);
      const header = this.header(current);
      if (!context.names["Links - old"]) {
        await this.ensureArchive(id, header);
        context = this.context(id);
        current = await this.values(id, context.names.Links);
      }
      let old = await this.values(id, context.names["Links - old"]);
      if (!old.length) {
        const source = this.property(id, context.names.Links),
          target = this.property(id, context.names["Links - old"]);
        await this.google.request(
          id,
          this.url(id) + ":batchUpdate",
          "POST",
          {
            requests: [
              {
                copyPaste: {
                  source: {
                    sheetId: source.sheetId,
                    startRowIndex: header,
                    endRowIndex: header + 1,
                    startColumnIndex: 0,
                    endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
                  },
                  destination: {
                    sheetId: target.sheetId,
                    startRowIndex: 0,
                    endRowIndex: 1,
                    startColumnIndex: 0,
                    endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
                  },
                  pasteType: "PASTE_NORMAL",
                },
              },
            ],
          },
          false,
        );
        await this.changed(id, context.revision, [
          context.names["Links - old"],
        ]);
        old = await this.values(id, context.names["Links - old"]);
      }
      this.header(old);
      const cutoff = this.archiveCutoff(id);
      while (await this.archive(id, current, old, cutoff)) {
        context = await this.tabs(id);
        context.revision = await this.version(id);
        current = await this.values(id, context.names.Links);
        old = await this.values(id, context.names["Links - old"]);
      }
      const saved = this.summary(id);
      const blacklist = linksOnly
          ? []
          : await this.values(id, context.names.Blacklist, "A:F"),
        info = linksOnly
          ? []
          : await this.values(id, context.names.Info, "A:B"),
        overview = linksOnly
          ? saved?.overview || []
          : await this.values(id, context.names.Overview, "A:F");
      const reds = new Map<string, Set<number>>();
      const valuesDone = performance.now();
      for (const [title, rows] of [
        [context.names.Links, current],
        [context.names["Links - old"], old],
      ] as [string, string[][]][])
        reds.set(title, await this.redRows(id, title, rows.length));
      // Grid hyperlinks may have display labels; retain their actual destinations.
      current =
        this.cache.values(
          id,
          this.sheet(id),
          context.names.Links,
          "values:A:O",
          context.revision,
        ) || current;
      old =
        this.cache.values(
          id,
          this.sheet(id),
          context.names["Links - old"],
          "values:A:O",
          context.revision,
        ) || old;
      const formattingDone = performance.now();
      const common = blacklist
          .slice(2)
          .map((row) => (row[0] || "").trim())
          .filter(Boolean),
        nativeBlacklist = blacklist.map((row) => [...row]);
      if (nativeBlacklist[1]) nativeBlacklist[1][0] = "Global blacklist";
      const existing = this.repo.applications(id),
        apps: CareerApplication[] = [],
        used = new Set<string>();
      {
        const changes: (() => void)[] = [];
        if (!linksOnly)
          importSheetTables(
            this.repo,
            this.repo.profile(id),
            [],
            nativeBlacklist,
            info,
          );
        for (const [title, rows, archived] of [
          [context.names.Links, current, false],
          [context.names["Links - old"], old, true],
        ] as [string, string[][], boolean][]) {
          const parsed = importLogRows(
              id,
              rows,
              existing.filter((a) => !used.has(a.id)),
              {
                allowLarge: true,
                preserveRows: true,
                date: this.today(id),
                sheetTitle: title,
              },
            ),
            bindings = new Map(
              this.bind(rows, parsed, title).map((binding) => [
                binding.id,
                binding,
              ]),
            );
          for (const app of parsed) {
            const binding = bindings.get(app.id);
            if (!binding) continue;
            const value = {
              ...app,
              sheetTab: title,
              sheetRow: binding.row,
              archived,
              excluded: reds.get(title)!.has(binding.row),
            };
            used.add(app.id);
            apps.push(value);
            changes.push(() => this.repo.saveApplication(value));
          }
        }
        await this.writeCacheChanges(changes);
        this.store(id, {
          sourceSheetId: this.sheet(id),
          tabRevisions: {
            ...saved?.tabRevisions,
            ...Object.fromEntries(
              (linksOnly
                ? ["Links", "Links - old"]
                : Object.keys(context.names)
              ).map((tab) => [tab, context.revision]),
            ),
          },
          revision: context.revision,
          titles: context.names,
          overview,
          applicationIds: apps.map((a) => a.id),
          currentCount: apps.filter((a) => !a.archived).length,
          archivedCount: apps.filter((a) => a.archived).length,
          redCount: [...reds.values()].reduce((sum, set) => sum + set.size, 0),
          loadedAt: Date.now(),
          commonDiffers: linksOnly
            ? saved?.commonDiffers || false
            : JSON.stringify(common) !==
              JSON.stringify(this.repo.globalBlacklist()),
          archiveCutoff: cutoff,
        });
      }
      if (this.options.report)
        try {
          await this.options.report(
            `Full sheet sync / ${this.repo.profile(id).preferredName || this.repo.profile(id).name}: ${apps.length} jobs; metadata/auth ${Math.round(metadataDone - began)} ms; values/archive ${Math.round(valuesDone - metadataDone)} ms; formatting/cache ${Math.round(formattingDone - valuesDone)} ms; local import ${Math.round(performance.now() - formattingDone)} ms; total ${Math.round(performance.now() - began)} ms.`,
          );
        } catch {
          /* Timing diagnostics must not fail a successful sync. */
        }
      return this.summary(id)!;
    } catch (error) {
      this.trace(
        id,
        `FULL SYNC FAILED after ${Math.round(performance.now() - began)} ms: ${(error as Error).message}`,
      );
      const summary = this.summary(id);
      if (summary) this.store(id, { ...summary, loading: undefined });
      throw error;
    } finally {
      this.loading.delete(id);
    }
  }
  private bind(
    rows: string[][],
    apps: CareerApplication[],
    tab: string,
  ): Binding[] {
    const header = this.header(rows),
      result: Binding[] = [],
      byKey = new Map<string, CareerApplication[]>();
    for (const app of apps) {
      const key = normalizedJobUrl(app.url) + "|" + app.date + "|" + app.title;
      const list = byKey.get(key) || [];
      list.push(app);
      byKey.set(key, list);
    }
    for (let index = header + 1; index < rows.length; index++) {
      const values = rows[index],
        url = normalizedJobUrl(values[4] || "");
      if (!url) continue;
      const date =
          linkDate(values[1] || "") ||
          (apps[0] ? this.today(apps[0].profileId) : ""),
        key =
          url +
          "|" +
          date +
          "|" +
          (values[2]?.trim() || (url ? "Untitled job" : "")),
        app = byKey.get(key)?.shift();
      if (app) result.push({ id: app.id, row: index + 1, tab, values });
    }
    return result;
  }
  async searchJobs(id: string, query: string, offset = 0) {
    if (
      query.trim().length < 2 ||
      query.length > 200 ||
      !Number.isInteger(offset) ||
      offset < 0
    )
      throw new Error("Enter at least two characters to search jobs.");
    const began = performance.now();
    this.trace(
      id,
      `ALL-DATE SEARCH START; offset=${offset}; query length=${query.trim().length}`,
    );
    const context = await this.tabs(id);
    context.revision = await this.version(id);
    const revision = context.revision;
    const sources = [context.names.Links, context.names["Links - old"]]
      .filter(Boolean)
      .map((title) => ({
        title,
        rowCount: this.property(id, title)?.gridProperties?.rowCount || 1000,
      }));
    let result: Awaited<ReturnType<typeof searchSheetPositions>>;
    try {
      result = await searchSheetPositions({
        profileId: id,
        sheetId: this.sheet(id),
        metadata: context.metadata,
        sources,
        query: query.trim(),
        offset,
        limit: 75,
        google: this.google,
        trace: (message) => this.trace(id, message),
      });
    } finally {
      // Helper-only writes should not invalidate otherwise current job/editor caches.
      await this.changed(id, revision);
    }
    const existing = this.repo.applications(id, true),
      selected: CareerApplication[] = [];
    for (const source of sources) {
      const positions = result.positions.filter(
        (p) => p.title === source.title,
      );
      const rows = new Map<number, string[]>(),
        red = new Set<number>();
      const spans = groups(positions.map((p) => p.row - 1)).map((group) => ({
        start: group.start + 1,
        end: group.end,
      }));
      const readMatches = async (batch: typeof spans): Promise<void> => {
        if (!batch.length) return;
        if (batch.length === 1) {
          const span = batch[0],
            values = await this.range(id, source.title, span.start, span.end);
          values.forEach((row, index) => rows.set(span.start + index, row));
          return;
        }
        const params = new URLSearchParams({
          valueRenderOption: "FORMATTED_VALUE",
          fields: "valueRanges(values)",
        });
        for (const span of batch)
          params.append(
            "ranges",
            quotedTab(source.title) + "!A" + span.start + (this.hasContent(id, source.title) ? ":Q" : ":O") + span.end,
          );
        try {
          const response = await this.google.request(
            id,
            this.url(id) + "/values:batchGet?" + params,
          );
          batch.forEach((span, i) =>
            strings(response.valueRanges?.[i]?.values || []).forEach(
              (row, index) => rows.set(span.start + index, this.logicalRow(id, source.title, row)),
            ),
          );
        } catch (error) {
          if (!/API response exceeds/.test((error as Error).message))
            throw error;
          const middle = Math.floor(batch.length / 2);
          await readMatches(batch.slice(0, middle));
          await readMatches(batch.slice(middle));
        }
      };
      for (let offset = 0; offset < spans.length; offset += 16) {
        const batch = spans.slice(offset, offset + 16);
        const links = new Map<number, Map<number, string>>();
        const [, marked] = await Promise.all([
          readMatches(batch),
          this.redBlock(
            id,
            source.title,
            batch[0].start,
            batch.at(-1)!.end,
            links,
            batch,
          ),
        ]);
        for (const at of marked) red.add(at);
        for (const [at, cells] of links) {
          const row = rows.get(at);
          if (row) for (const [column, url] of cells) row[column] = url;
        }
      }
      let dateIndex: string[][] | undefined;
      for (const position of positions) {
        const row = rows.get(position.row);
        if (!row || !row[4]) continue;
        if (!linkDate(row[1] || "")) {
          dateIndex ??= await this.range(
            id,
            source.title,
            1,
            Math.max(...positions.map((p) => p.row)),
            "B",
            "C",
          );
          for (let at = position.row - 1; at >= 0; at--) {
            const date =
              linkDate(dateIndex[at]?.[0] || "") ||
              linkDate(dateIndex[at]?.[1] || "");
            if (date) {
              row[1] = date;
              break;
            }
          }
        }
        const candidates = existing
          .filter((a) => !selected.some((s) => s.id === a.id))
          .sort(
            (a, b) =>
              Number(
                b.sheetTab === source.title && b.sheetRow === position.row,
              ) -
              Number(
                a.sheetTab === source.title && a.sheetRow === position.row,
              ),
          );
        const parsed = importLogRows(
          id,
          [visibleLogHeaders.map(String), row],
          candidates,
          {
            allowLarge: true,
            preserveRows: true,
            date: this.today(id),
            sheetTitle: source.title,
          },
        )[0];
        if (!parsed) continue;
        selected.push({
          ...parsed,
          sheetTab: source.title,
          sheetRow: position.row,
          archived: source.title === context.names["Links - old"],
          excluded: red.has(position.row),
        });
      }
    }
    await this.writeCacheChanges(
      selected.map((app) => () => this.repo.saveApplication(app)),
    );
    const before = this.summary(id);
    const all = new Map(this.applications(id, true).map((a) => [a.id, a]));
    for (const app of selected) all.set(app.id, app);
    this.store(id, {
      ...before,
      sourceSheetId: this.sheet(id),
      titles: context.names,
      overview: before?.overview || [],
      applicationIds: [...all.keys()],
      redCount: [...all.values()].filter((a) => a.excluded).length,
      loadedAt: Date.now(),
      commonDiffers: before?.commonDiffers || false,
      currentCount: [...all.values()].filter((a) => !a.archived).length,
      archivedCount: [...all.values()].filter((a) => a.archived).length,
    });
    const order = new Map(
      result.positions.map((p, i) => [p.title + ":" + p.row, i]),
    );
    selected.sort(
      (a, b) =>
        order.get(a.sheetTab + ":" + a.sheetRow)! -
        order.get(b.sheetTab + ":" + b.sheetRow)!,
    );
    this.trace(
      id,
      `ALL-DATE SEARCH COMPLETE; ${selected.length} jobs fetched; total ${Math.round(performance.now() - began)} ms; full-sheet sync not used`,
    );
    return {
      applications: selected.map((a) => ({ ...a, description: "" })),
      hasMore: result.hasMore,
      nextOffset: result.nextOffset,
    };
  }
  /** Read a lightweight row index; download descriptions and other cells only for the chosen day. */
  async syncDate(id: string, date: string, ifChanged = false) {
    const began = performance.now();
    this.trace(
      id,
      `DATE SYNC START ${date}; only this date's job rows requested`,
    );
    if (!linkDate(date)) throw new Error("Choose a valid date.");
    const checkedRevision = ifChanged ? await this.version(id) : undefined;
    const saved = this.summary(id);
    if (
      ifChanged &&
      checkedRevision &&
      saved?.sourceSheetId === this.sheet(id) &&
      (saved.dateRevisions?.[date] === checkedRevision ||
        (saved.revision === checkedRevision &&
          saved.archiveCutoff === this.archiveCutoff(id)))
    ) {
      this.trace(
        id,
        `DATE SYNC ${date}: unchanged revision ${checkedRevision}; using cached links without downloading rows`,
      );
      return Number(this.repo.db.connection.prepare(
        "SELECT count(*) AS n FROM career_applications WHERE profile_id=? AND json_extract(data,'$.date')=? AND id IN (SELECT value FROM json_each(?))"
      ).get(id, date, JSON.stringify(saved.applicationIds))?.n);
    }
    const [context, revision] = await Promise.all([
      this.tabs(id, false, true, checkedRevision),
      checkedRevision === undefined
        ? this.version(id)
        : Promise.resolve(checkedRevision),
    ]);
    context.revision = revision;
    this.trace(
      id,
      `DATE SYNC ${date}: metadata/auth ready after ${Math.round(performance.now() - began)} ms; revision=${revision || "unavailable (revision cache disabled)"}`,
    );
    const metadataDone = performance.now();
    let indexesDone = 0;
    let indexMs = 0;
    const before = saved;
    const existing = this.repo.applications(id, true, date);
    const liveIds = new Set(before && (!before.sourceSheetId || before.sourceSheetId === this.sheet(id)) ? before.applicationIds : []);
    // Only membership and totals from other dates are needed. The date index covers this query.
    const retained = this.repo.db.connection.prepare(
      `SELECT id,json_extract(data,'$.archived') AS archived,json_extract(data,'$.excluded') AS excluded
       FROM career_applications INDEXED BY career_application_date WHERE profile_id=?
       AND json_extract(data,'$.date') IS NOT ? AND id IN (SELECT value FROM json_each(?))`
    ).all(id, date, JSON.stringify([...liveIds]));
    const selected: CareerApplication[] = [];
    const selectedIds = new Set<string>();
    // Historical/inactive duplicates must not steal IDs returned by clipboard insertion.
    existing.sort(
      (a, b) =>
        Number(liveIds.has(b.id)) - Number(liveIds.has(a.id)) ||
        a.sheetTab.localeCompare(b.sheetTab) ||
        a.sheetRow - b.sheetRow,
    );
    this.trace(
      id,
      `DATE SYNC ${date}: loaded ${existing.length} existing job identities and ${liveIds.size} cached jobs in ${Math.round(performance.now() - metadataDone)} ms`,
    );
    this.loading.set(id, { tab: "Links / " + date, rows: 0, total: 0 });
    try {
      const sources = await Promise.all(
        (
          [
            [context.names.Links, false],
            [context.names["Links - old"], true],
          ] as [string, boolean][]
        ).map(async ([title, archived]) => {
          if (!title) return undefined;
          const count =
            this.property(id, title)?.gridProperties?.rowCount || 1000;
          const matching: number[] = [];
          const indexBegan = performance.now();
          // Column B already indexes date sections. Cache only these small values,
          // never descriptions or formatting from unrelated dates.
          for (let start = 1; start <= count; start += 20000) {
            const end = Math.min(count, start + 19999);
            let index = this.cache.get(
              id,
              this.sheet(id),
              title,
              "values:B:B",
              start,
              end,
              context.revision,
            ) as string[][] | undefined;
            this.trace(
              id,
              `${title}!B${start}:B${end}: date-index cache ${index ? "HIT" : "MISS"}; locating ${date}`,
            );
            if (!index) {
              index = await this.range(id, title, start, end, "B", "B");
              this.cache.put(
                id,
                this.sheet(id),
                title,
                "values:B:B",
                start,
                end,
                context.revision,
                index,
              );
            }
            index.forEach((row, i) => {
              if (linkDate(row[0] || "") === date) matching.push(start + i);
            });
            // Values responses omit trailing empty rows: do not scan unused grid capacity.
            if (index.length < end - start + 1) break;
          }
          indexMs += performance.now() - indexBegan;
          indexesDone++;
          this.trace(
            id,
            `${title}: date index complete in ${Math.round(performance.now() - indexBegan)} ms; ${matching.length} matching job rows for ${date}; ${groups(matching.map((n) => n - 1)).length} contiguous ranges`,
          );
          const rows: string[][] = [visibleLogHeaders.map(String)],
            rowNumbers: number[] = [],
            red = new Set<number>();
          for (const group of groups(matching.map((n) => n - 1))) {
            for (let at = group.start; at < group.end; at += 128) {
              const end = Math.min(group.end, at + 128);
              const resolved = new Map<number, Map<number, string>>();
              const chunkBegan = performance.now();
              this.trace(
                id,
                `${title}: loading date chunk A${at + 1}:O${end} plus formatting A:E,K:L`,
              );
              const [block, marked] = await Promise.all([
                this.range(id, title, at + 1, end),
                this.redBlock(id, title, at + 1, end, resolved),
              ]);
              for (const n of marked) red.add(n);
              for (let k = 0; k < block.length; k++) {
                let row = block[k];
                for (const [column, target] of resolved.get(at + k + 1) || [])
                  row[column] = target;
                if (
                  [4, 10, 11].some(
                    (c) => row[c] && !/^(https?|file):\/\//i.test(row[c]),
                  )
                )
                  row = await this.resolveLinks(id, title, at + k + 1, row);
                rows.push(row);
                rowNumbers.push(at + k + 1);
              }
              this.trace(
                id,
                `${title}: date chunk rows ${at + 1}-${end} finished in ${Math.round(performance.now() - chunkBegan)} ms; ${block.length} rows, ${resolved.size} rows with resolved hyperlinks, ${marked.length} red markers`,
              );
            }
          }
          return { title, archived, rows, rowNumbers, red };
        }),
      );
      const networkDone = performance.now();
      for (const source of sources) {
        if (!source) continue;
        const { title, archived, rows, rowNumbers, red } = source;
        const importBegan = performance.now();
        this.trace(
          id,
          `${title}: importing ${rows.length - 1} downloaded rows into job records`,
        );
        const parsed = importLogRows(
          id,
          rows,
          existing.filter(a => !selectedIds.has(a.id)),
          { preserveRows: true, allowLarge: true, date, sheetTitle: title },
        );
        const bindings = this.bind(rows, parsed, title),
          byId = new Map(parsed.map((app) => [app.id, app]));
        for (const binding of bindings) {
          const app = byId.get(binding.id)!;
          const sheetRow = rowNumbers[binding.row - 2];
          if (!sheetRow) continue;
          const saved = {
            ...app,
            sheetTab: title,
            sheetRow,
            archived,
            excluded: red.has(sheetRow),
          };
          selected.push(saved);
          selectedIds.add(saved.id);
        }
        this.trace(
          id,
          `${title}: import/bind complete; ${parsed.length} jobs in ${Math.round(performance.now() - importBegan)} ms`,
        );
      }
      const cacheBegan = performance.now();
      this.trace(
        id,
        `DATE SYNC ${date}: saving ${selected.length} jobs to local cache in groups of 32`,
      );
      await this.writeCacheChanges(
        selected.map((app) => () => this.repo.saveApplication(app)),
      );
      const all = [...retained.map(row => ({id: String(row.id), archived: !!row.archived, excluded: !!row.excluded})), ...selected];
      this.trace(
        id,
        `DATE SYNC ${date}: local job writes complete in ${Math.round(performance.now() - cacheBegan)} ms; storing summary for ${all.length} total cached jobs`,
      );
      this.store(id, {
        titles: context.names,
        overview: before?.overview || [],
        applicationIds: all.map((a) => a.id),
        redCount: all.filter((a) => a.excluded).length,
        loadedAt: Date.now(),
        commonDiffers: before?.commonDiffers || false,
        sourceSheetId: this.sheet(id),
        revision: before?.revision,
        archiveCutoff: before?.archiveCutoff,
        tabRevisions: before?.tabRevisions,
        dateRevisions: { ...before?.dateRevisions, [date]: context.revision },
        currentCount: all.filter((a) => !a.archived).length,
        archivedCount: all.filter((a) => a.archived).length,
      });
      if (this.options.report)
        try {
          await this.options.report(
            "Links sync / " +
              (this.repo.profile(id).preferredName ||
                this.repo.profile(id).name) +
              " / " +
              date +
              ": " +
              selected.length +
              " jobs; metadata/auth " +
              Math.round(metadataDone - began) +
              " ms; date indexes " +
              Math.round(indexMs) +
              " ms total across " +
              indexesDone +
              " tabs; rows/formatting network " +
              Math.round(networkDone - metadataDone) +
              " ms including indexes; local import/cache " +
              Math.round(performance.now() - networkDone) +
              " ms; total " +
              Math.round(performance.now() - began) +
              " ms.",
          );
        } catch {
          /* A timing diagnostic must not fail a successful sync. */
        }
      this.trace(
        id,
        `DATE SYNC COMPLETE ${date}: ${selected.length} jobs; total ${Math.round(performance.now() - began)} ms`,
      );
      return selected.length;
    } catch (error) {
      this.trace(
        id,
        `DATE SYNC FAILED ${date} after ${Math.round(performance.now() - began)} ms: ${(error as Error).message}`,
      );
      throw error;
    } finally {
      this.loading.delete(id);
    }
  }
  /** Sort job rows only; date separator rows and all other dates stay fixed. */
  async sortByStack(
    id: string,
    date: string,
    direction: "asc" | "desc" = "asc",
  ) {
    await this.syncDate(id, date);
    const revision = this.context(id).revision;
    const apps = this.applications(id, true, date);
    const requests: unknown[] = [],
      titles = [...new Set(apps.map((a) => a.sheetTab))];
    for (const title of titles) {
      const property = this.property(id, title);
      let number = 1;
      for (const group of groups(
        apps.filter((a) => a.sheetTab === title).map((a) => a.sheetRow - 1),
      )) {
        if (group.end - group.start >= 2) requests.push({
          sortRange: {
            range: {
              sheetId: property.sheetId,
              startRowIndex: group.start,
              endRowIndex: group.end,
              startColumnIndex: 0,
              endColumnIndex: property.gridProperties?.columnCount || 26,
            },
            sortSpecs: [
              {
                dimensionIndex: 6,
                sortOrder: direction === "asc" ? "ASCENDING" : "DESCENDING",
              },
            ],
          },
        });
        // Sorting moves the original A values with their jobs. Rewrite only A
        // afterward in the same atomic update, continuing across row groups.
        for (let at = group.start; at < group.end; at += 512) {
          const length = Math.min(512, group.end - at);
          requests.push({
            updateCells: {
              start: { sheetId: property.sheetId, rowIndex: at, columnIndex: 0 },
              rows: Array.from({ length }, (_, index) => ({
                values: [{ userEnteredValue: { numberValue: number + index } }],
              })),
              fields: "userEnteredValue",
            },
          });
          number += length;
        }
      }
    }
    if (!requests.length) return;
    if (revision && (await this.version(id)) !== revision)
      throw new Error(
        "Links changed while preparing the sort. Try sorting again.",
      );
    await this.google.request(
      id,
      this.url(id) + ":batchUpdate",
      "POST",
      { requests },
      false,
    );
    this.changedLocally(id, titles);
    await this.syncDate(id, date);
  }
  // Release SQLite's writer lock between short batches so recording/settings writes never wait for a full sync.
  private async writeCacheChanges(changes: (() => void)[]) {
    for (let offset = 0; offset < changes.length; offset += 32) {
      this.repo.db.transaction(() => {
        for (const change of changes.slice(offset, offset + 32)) change();
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  private pendingTabReads = new Map<string, Promise<SheetTabResult>>();
  private readIsolatedTab(id: string, tab: "Overview" | "Blacklist") {
    const sheet = this.sheet(id),
      key = id + ":" + sheet + ":" + tab;
    const existing = this.pendingTabReads.get(key);
    if (existing) return existing;
    const pending = (async () => {
      const result =
        typeof this.google.readTab === "function"
          ? await this.google.readTab(id, tab)
          : await readSheetTab(sheet, tab, (url) =>
              this.google.request(id, url),
            );
      if (this.sheet(id) !== sheet)
        throw new Error(
          "This profile's linked sheet changed while loading. Refresh the selected tab again.",
        );
      if (tab === "Blacklist") {
        this.cache.invalidate(id, sheet, [result.title]);
        this.cache.saveEditor(id, sheet, "Blacklist", result.rows);
        const profile = this.repo.profile(id);
        const blacklist = result.rows.map((row) => [...row]);
        if (blacklist[1]) blacklist[1][0] = "Global blacklist";
        importSheetTables(this.repo, profile, [], blacklist, []);
      }
      if (tab === "Overview")
        this.overviews.set(id, { sheet, rows: result.rows });
      return result;
    })();
    this.pendingTabReads.set(key, pending);
    const clear = () => {
      if (this.pendingTabReads.get(key) === pending)
        this.pendingTabReads.delete(key);
    };
    void pending.then(clear, clear);
    return pending;
  }
  async readOverview(id: string) {
    return (await this.readIsolatedTab(id, "Overview")).rows;
  }
  async refreshTab(
    id: string,
    tab: "Overview" | "Blacklist" | "Info" | "Links",
  ) {
    if (tab === "Overview" || tab === "Blacklist")
      return (await this.readIsolatedTab(id, tab)).rows.length;
    if (tab === "Links") return this.pull(id, true, true);
    const context = await this.tabs(id, false, false);
    context.editor = true;
    context.revision = await this.version(id);
    const title = context.names.Info;
    this.cache.invalidate(id, this.sheet(id), [title]);
    const rows = await this.values(id, title, "A:B"),
      summary = this.summary(id),
      profile = this.repo.profile(id);
    const peerRows = this.cache.editor(id, this.sheet(id), "Blacklist");
    const blacklist = (peerRows || []).map((row) => [...row]);
    if (blacklist[1]) blacklist[1][0] = "Global blacklist";
    importSheetTables(this.repo, profile, [], blacklist, rows);
    if (!peerRows)
      this.repo.saveProfile({
        ...this.repo.profile(id),
        blacklist: profile.blacklist,
        allowedStacks: profile.allowedStacks,
        resumeTypes: profile.resumeTypes,
        stacksConfigured: profile.stacksConfigured,
      });
    this.store(id, {
      ...(summary || {
        titles: context.names,
        applicationIds: [],
        overview: [],
        redCount: 0,
        commonDiffers: false,
        loadedAt: 0,
      }),
      sourceSheetId: this.sheet(id),
      loadedAt: Date.now(),
      tabRevisions: { ...summary?.tabRevisions, Info: context.revision },
    });
    return rows.length;
  }
  private async editorContext(id: string, includeNamedRanges = false) {
    const context = await this.tabs(id, includeNamedRanges, false);
    context.editor = true;
    this.loading.delete(id);
    context.revision = await this.version(id);
    return context;
  }
  private async refreshProfileFields(
    id: string,
    changedTab: "Info" | "Blacklist",
  ) {
    const context = this.context(id),
      blacklist = (
        changedTab === "Info"
          ? this.cache.editor(id, this.sheet(id), "Blacklist") ||
            (await this.values(id, context.names.Blacklist, "A:F"))
          : await this.values(id, context.names.Blacklist, "A:F")
      ).map((row) => [...row]),
      info =
        changedTab === "Blacklist"
          ? this.cache.editor(id, this.sheet(id), "Info") ||
            (await this.values(id, context.names.Info, "A:B"))
          : await this.values(id, context.names.Info, "A:B");
    if (blacklist[1]) blacklist[1][0] = "Global blacklist";
    importSheetTables(this.repo, this.repo.profile(id), [], blacklist, info);
  }
  private async ready(id: string, date?: string) {
    const context = await this.tabs(id);
    context.revision = await this.version(id);
    const summary = this.summary(id);
    if (
      !summary ||
      summary.sourceSheetId !== this.sheet(id) ||
      !context.revision ||
      (summary.revision !== context.revision &&
        (!date || summary.dateRevisions?.[date] !== context.revision)) ||
      (!date && summary.archiveCutoff !== this.archiveCutoff(id))
    ) {
      this.trace(
        id,
        `cached view not ready/current; ${date ? `refreshing date ${date}` : "starting full-sheet sync"}`,
      );
      if (date) await this.syncDate(id, date);
      else await this.pull(id);
    }
    return this.context(id);
  }
  private async write(
    id: string,
    data: { range: string; values: unknown[][] }[],
  ) {
    if (!data.length) return;
    const context = this.context(id),
      revision = context.revision;
    let pending: typeof data = [];
    let bytes = 0;
    const flush = async () => {
      if (pending.length)
        await this.google.request(
          id,
          this.url(id) + "/values:batchUpdate",
          "POST",
          { valueInputOption: "RAW", data: pending },
        );
      pending = [];
      bytes = 0;
    };
    for (const change of data) {
      const size = Buffer.byteLength(JSON.stringify(change));
      if (pending.length && (bytes + size > 1500000 || pending.length >= 200))
        await flush();
      pending.push(change);
      bytes += size;
    }
    await flush();
    if (!revision) {
      const titles = new Set<string>([context.names.Overview]);
      for (const change of data) {
        const match = /^'((?:[^']|'')+)'!/.exec(change.range);
        if (match) titles.add(match[1].replace(/''/g, "'"));
      }
      this.changedLocally(id, [...titles]);
      return;
    }
    for (const change of data) {
      const match = /^'((?:[^']|'')+)'!([A-Z]+)(\d+)/.exec(change.range);
      if (match && this.hasContent(id, match[1].replace(/''/g, "'"))) this.cache.invalidate(id, this.sheet(id), [match[1].replace(/''/g, "'")]);
      else if (match)
        this.cache.patch(
          id,
          this.sheet(id),
          match[1].replace(/''/g, "'"),
          Number(match[3]),
          match[2].charCodeAt(0) - 65,
          strings(change.values),
        );
    }
    await this.changed(id, revision, [context.names.Overview]);
  }
  private async resolveLinks(
    id: string,
    title: string,
    index: number,
    row: string[],
  ) {
    const began = performance.now();
    this.trace(
      id,
      `${title}!E${index}:L${index}: FALLBACK hyperlink lookup; verifying destinations; non-URL labels=${[
        4, 10, 11,
      ]
        .filter((c) => row[c] && !/^(https?|file):\/\//i.test(row[c]))
        .map((c) => columnName(c))
        .join(",")}`,
    );
    const grid = await this.google.request(
      id,
      this.url(id) +
        "?includeGridData=true&ranges=" +
        encodeURIComponent(quotedTab(title) + "!E" + index + ":L" + index) +
        "&fields=sheets.data(startColumn,rowData.values(hyperlink,userEnteredValue.formulaValue,textFormatRuns.format.link.uri))",
    );
    const values = [...row];
    for (const sheet of grid.sheets || [])
      for (const block of sheet.data || [])
        for (const [offset, cell] of (
          block.rowData?.[0]?.values || []
        ).entries()) {
          const column = (block.startColumn ?? 4) + offset;
          if (![4, 10, 11].includes(column)) continue;
          const target =
            cell.hyperlink ||
            cell.textFormatRuns?.find((r: any) => r.format?.link?.uri)?.format
              .link.uri ||
            /^=HYPERLINK\(\s*"([^"]+)"/i.exec(
              cell.userEnteredValue?.formulaValue || "",
            )?.[1];
          if (target && /^https?:\/\//i.test(target)) values[column] = target;
        }
    this.trace(
      id,
      `${title}!E${index}:L${index}: fallback lookup complete in ${Math.round(performance.now() - began)} ms; ${[4, 10, 11].filter((c) => values[c] !== row[c]).length} links resolved`,
    );
    return values;
  }
  /** Refresh only the opened job so comments and salary match its current sheet row. */
  async readApplication(id: string, key: string) {
    const current = this.repo.application(id, key);
    if (!this.contexts.get(id)?.contentTabs) await this.tabs(id);
    let row =
      (
        await this.range(
          id,
          current.sheetTab,
          current.sheetRow,
          current.sheetRow,
        )
      )[0] || [];
    if (
      [4, 10, 11].some((c) => row[c] && !/^(https?|file):\/\//i.test(row[c])) ||
      (row[4] && normalizedJobUrl(row[4]) !== normalizedJobUrl(current.url))
    )
      row = await this.resolveLinks(
        id,
        current.sheetTab,
        current.sheetRow,
        row,
      );
    if (
      normalizedJobUrl(row[4] || "") !== normalizedJobUrl(current.url) ||
      (row[2]?.trim() || "Untitled job") !== current.title ||
      (linkDate(row[1] || "") || this.today(id)) !== current.date
    ) {
      this.trace(
        id,
        `job row ${current.sheetRow} identity changed; readApplication falling back to date sync ${current.date}`,
      );
      await this.syncDate(id, current.date);
      if (!this.applications(id, true).some((a) => a.id === key))
        throw new Error(
          "This job moved or was removed. Refresh Links before editing.",
        );
      return this.repo.application(id, key);
    }
    const parsed = importLogRows(
      id,
      [visibleLogHeaders.map(String), row],
      [current],
      { preserveRows: true, date: current.date, sheetTitle: current.sheetTab },
    )[0];
    if (!parsed)
      throw new Error(
        "This sheet row could not be read. Refresh Links before editing.",
      );
    return this.repo.saveApplication({
      ...parsed,
      id: key,
      sheetTab: current.sheetTab,
      sheetRow: current.sheetRow,
      archived: current.archived,
      excluded: current.excluded,
    });
  }
  /** Bulk clear: inspect only job identity columns B:E, then update H and K:O in grouped ranges. */
  async clearGenerationResults(
    id: string,
    ids: string[],
    kind: "salary" | "documents" | "all",
  ) {
    const chosen = new Set(ids),
      all = this.applications(id, true),
      apps = all.filter((app) => chosen.has(app.id));
    if (!apps.length) return [];
    const context = await this.tabs(id),
      revision = await this.version(id);
    context.revision = revision;
    type Span = { title: string; start: number; end: number };
    const cells = new Map<string, string[]>(),
      cellKey = (title: string, row: number) => title + ":" + row;
    const urlText = (value: string) =>
      /^=HYPERLINK\(\s*"((?:[^"]|"")*)"/i
        .exec(value)?.[1]
        .replace(/""/g, '"') || value;
    const needsTarget = (title: string, row: string[]) =>
      !!row[3] &&
      (!/^https?:\/\//i.test(urlText(row[3])) ||
        apps.some(
          (app) =>
            app.sheetTab === title &&
            app.title === (row[1]?.trim() || "Untitled job") &&
            app.company === (row[2]?.trim() || "To review") &&
            (!linkDate(row[0] || "") || app.date === linkDate(row[0])) &&
            normalizedJobUrl(app.url) !== normalizedJobUrl(urlText(row[3])),
        ));
    const read = async (spans: Span[]): Promise<void> => {
      const query = new URLSearchParams({
        valueRenderOption: "FORMATTED_VALUE",
        fields: "valueRanges(values)",
      });
      for (const span of spans)
        query.append(
          "ranges",
          quotedTab(span.title) + "!B" + span.start + ":E" + span.end,
        );
      let response;
      try {
        response = await this.google.request(
          id,
          this.url(id) + "/values:batchGet?" + query,
        );
      } catch (error) {
        if (!/API response exceeds/.test((error as Error).message)) throw error;
        if (spans.length > 1) {
          const mid = Math.floor(spans.length / 2);
          await read(spans.slice(0, mid));
          await read(spans.slice(mid));
          return;
        }
        const span = spans[0];
        if (span.start === span.end) throw error;
        const mid = Math.floor((span.start + span.end) / 2);
        await read([{ ...span, end: mid }]);
        await read([{ ...span, start: mid + 1 }]);
        return;
      }
      spans.forEach((span, index) => {
        const rows = strings(response.valueRanges?.[index]?.values || []);
        for (let row = span.start; row <= span.end; row++)
          cells.set(cellKey(span.title, row), rows[row - span.start] || []);
      });
      const unresolved = spans.filter((span) =>
        Array.from(
          { length: span.end - span.start + 1 },
          (_, i) => cells.get(cellKey(span.title, span.start + i))!,
        ).some((row) => needsTarget(span.title, row)),
      );
      if (unresolved.length) {
        const params = new URLSearchParams({
          includeGridData: "true",
          fields:
            "sheets(properties(title),data(startRow,rowData.values(hyperlink,userEnteredValue.formulaValue,textFormatRuns.format.link.uri)))",
        });
        for (const span of unresolved)
          params.append(
            "ranges",
            quotedTab(span.title) + "!E" + span.start + ":E" + span.end,
          );
        const grid = await this.google.request(id, this.url(id) + "?" + params);
        for (const sheet of grid.sheets || [])
          for (const block of sheet.data || [])
            for (const [offset, item] of (block.rowData || []).entries()) {
              const cell = item.values?.[0],
                value =
                  cell?.hyperlink ||
                  cell?.userEnteredValue?.formulaValue ||
                  cell?.textFormatRuns?.find(
                    (run: any) => run.format?.link?.uri,
                  )?.format.link.uri;
              const row = cells.get(
                cellKey(
                  sheet.properties?.title || unresolved[0].title,
                  (block.startRow || 0) + offset + 1,
                ),
              );
              if (row && value) row[3] = urlText(value);
            }
      }
    };
    const spans: Span[] = [];
    for (const title of new Set(apps.map((a) => a.sheetTab)))
      for (const group of groups(
        apps.filter((a) => a.sheetTab === title).map((a) => a.sheetRow - 1),
      ))
        for (let row = group.start + 1; row <= group.end; row += 512)
          spans.push({
            title,
            start: row,
            end: Math.min(group.end, row + 511),
          });
    let pending: Span[] = [],
      size = 0,
      rows = 0;
    for (const span of spans) {
      const bytes = encodeURIComponent(quotedTab(span.title)).length + 50;
      if (
        pending.length &&
        (size + bytes > 5000 || rows + span.end - span.start + 1 > 512)
      ) {
        await read(pending);
        pending = [];
        size = 0;
        rows = 0;
      }
      pending.push(span);
      size += bytes;
      rows += span.end - span.start + 1;
    }
    if (pending.length) await read(pending);
    const matches = (app: CareerApplication, row: string[]) =>
      normalizedJobUrl(urlText(row[3] || "")) === normalizedJobUrl(app.url) &&
      (linkDate(row[0] || "") || app.date) === app.date &&
      (row[1]?.trim() || "Untitled job") === app.title &&
      String(row[2] || "").trim() === app.company;
    const positions = new Map(apps.map((app) => [app.id, app.sheetRow]));
    // If rows moved, rebuild just the narrow identity index, without descriptions or generation values.
    for (const title of new Set(
      apps
        .filter(
          (app) =>
            !matches(app, cells.get(cellKey(app.sheetTab, app.sheetRow)) || []),
        )
        .map((app) => app.sheetTab),
    )) {
      const candidates = all
          .filter((app) => app.sheetTab === title)
          .sort((a, b) => a.sheetRow - b.sheetRow),
        byIdentity = new Map<string, CareerApplication[]>(),
        found = new Map<string, number[]>();
      const key = (date: string, title: string, company: string, url: string) =>
        JSON.stringify([
          date,
          title.trim(),
          company.trim(),
          normalizedJobUrl(url),
        ]);
      for (const app of candidates) {
        const identity = key(app.date, app.title, app.company, app.url);
        byIdentity.set(identity, [...(byIdentity.get(identity) || []), app]);
      }
      const count = this.property(id, title)?.gridProperties?.rowCount || 1000;
      const index = await this.range(id, title, 1, count, "B", "E");
      const unresolved = index.flatMap((row, i) =>
        row[3] && (!row[0] || linkDate(row[0])) && needsTarget(title, row)
          ? [{ title, start: i + 1, end: i + 1 }]
          : [],
      );
      for (let offset = 0; offset < unresolved.length; offset += 20)
        await read(unresolved.slice(offset, offset + 20));
      let sectionDate = this.today(id);
      for (const [offset, raw] of index.entries()) {
        const row = offset + 1,
          values = unresolved.length
            ? cells.get(cellKey(title, row)) || raw
            : raw;
        const date =
          linkDate(values[0] || "") ||
          (!values[3] ? linkDate(values[1] || "") : undefined);
        if (date) sectionDate = date;
        if (!values[3]) continue;
        const identity = key(
          date || sectionDate,
          values[1] || "Untitled job",
          values[2] || "",
          urlText(values[3]),
        );
        if (byIdentity.has(identity))
          found.set(identity, [...(found.get(identity) || []), row]);
      }
      for (const [identity, list] of byIdentity) {
        if (!list.some((app) => chosen.has(app.id))) continue;
        const located = found.get(identity) || [];
        if (located.length !== list.length)
          throw new Error(
            "Selected jobs moved or duplicate rows changed in Google Sheets. Refresh this date before clearing results.",
          );
        list.forEach((app, index) => positions.set(app.id, located[index]));
      }
    }
    if (revision && (await this.version(id)) !== revision)
      throw new Error(
        "Links changed while preparing to clear results. Retry the clear operation.",
      );
    const data: { range: string; values: unknown[][] }[] = [];
    const clearedStatuses = new Map(apps.map(app => [app.id, app.generationStatus && {
      tailor: kind === "salary" && hasGenerationResult(app, "tailor") ? "Done" as const : "Ready" as const,
      salary: kind === "documents" && hasGenerationResult(app, "salary") ? "Done" as const : "Ready" as const,
    }]));
    const byPosition = new Map(apps.map(app => [cellKey(app.sheetTab, positions.get(app.id)!), app.id]));
    for (const title of new Set(apps.map((a) => a.sheetTab)))
      for (const group of groups(
        apps
          .filter((a) => a.sheetTab === title)
          .map((a) => positions.get(a.id)! - 1),
      )) {
        const first = group.start + 1,
          last = group.end,
          count = last - first + 1;
        if (kind !== "documents")
          data.push({
            range: quotedTab(title) + "!H" + first + ":H" + last,
            values: Array.from({ length: count }, () => [""]),
          });
        const column = kind === "salary" ? columnName(this.physicalColumn(id, title, 12)) : "K";
        data.push({
          range: quotedTab(title) + "!" + column + first + ":" + columnName(this.physicalColumn(id, title, 14)) + last,
          values: Array.from({length: count}, (_, offset) => {
            const cleared = clearedStatuses.get(byPosition.get(cellKey(title, first + offset))!);
            const status = cleared ? formatGenerationStatus(cleared) : "Ready";
            return kind === "salary" ? ["", "", status] :
              this.physicalRow(id, title, Array(12).fill("").concat(["", "", status])).slice(10);
          }),
        });
      }
    await this.wrapStatusColumns(id, new Set(apps.filter(app => app.generationStatus).map(app => app.sheetTab)));
    await this.write(id, data);
    for (let offset = 0; offset < apps.length; offset += 32) {
      this.repo.clearGenerationResults(
        id,
        apps.slice(offset, offset + 32).map((app) => ({
          id: app.id,
          sheetTab: app.sheetTab,
          sheetRow: positions.get(app.id)!,
          generationStatus: clearedStatuses.get(app.id),
        })),
        kind,
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    if (kind !== "salary") {
      const superseded = this.supersededDocumentRows(id, apps, all);
      this.repo.clearGenerationResults(id, superseded, "documents");
      await this.cleanGeneratedFiles(id);
    }
    return apps.map((app) => app.id);
  }
  /** Relocate an edited job using identity columns only; never reload job descriptions or other tabs. */
  private async locateEditedJob(
    id: string,
    identity: CareerApplication,
    indexes: Map<string, string[][]>,
  ) {
    const context = this.context(id);
    const titles = [
      ...new Set(
        [
          identity.sheetTab,
          context.names.Links,
          context.names["Links - old"],
        ].filter(Boolean),
      ),
    ];
    const sameIdentity = (app: CareerApplication) =>
      app.date === identity.date &&
      app.title === identity.title &&
      app.company === identity.company &&
      normalizedJobUrl(app.url) === normalizedJobUrl(identity.url);
    const siblings = this.repo
      .applications(id, true)
      .filter(sameIdentity)
      .sort((a, b) => a.sheetRow - b.sheetRow);
    for (const title of titles) {
      let index = indexes.get(title);
      if (!index) {
        index = [];
        const count =
          this.property(id, title)?.gridProperties?.rowCount || 1000;
        this.trace(
          id,
          `${title}: locating moved job using B:E identity index only (${count} grid rows)`,
        );
        for (let start = 1; start <= count; start += 4000) {
          const end = Math.min(count, start + 3999);
          const rows = await this.range(id, title, start, end, "B", "E");
          for (let offset = 0; offset <= end - start; offset++)
            index.push(rows[offset] || []);
        }
        indexes.set(title, index);
      }
      const found: number[] = [];
      let sectionDate = this.today(id);
      for (const [offset, row] of index.entries()) {
        const date =
          linkDate(row[0] || "") || (!row[3] ? linkDate(row[1] || "") : "");
        if (date) sectionDate = date;
        if (
          !row[3] ||
          (date || sectionDate) !== identity.date ||
          (row[1]?.trim() || "Untitled job") !== identity.title ||
          (row[2]?.trim() || "To review") !== identity.company
        )
          continue;
        let url = row[3];
        if (
          !/^https?:\/\//i.test(url) ||
          normalizedJobUrl(url) !== normalizedJobUrl(identity.url)
        ) {
          url = (
            await this.resolveLinks(id, title, offset + 1, [
              "",
              row[0],
              row[1],
              row[2],
              url,
            ])
          )[4];
          row[3] = url;
        }
        if (normalizedJobUrl(url) === normalizedJobUrl(identity.url))
          found.push(offset + 1);
      }
      if (!found.length) continue;
      const local = siblings.filter((app) => app.sheetTab === title);
      // Repeated identical links retain their ordinal only when both counts agree.
      if (
        found.length > 1 &&
        (local.length !== found.length ||
          !local.some((app) => app.id === identity.id))
      )
        throw new CareerSheetIdentityError(
          identity.id,
          "This job has ambiguous duplicate rows in Google Sheets. Refresh this date before saving.",
        );
      if (local.length > found.length)
        throw new CareerSheetIdentityError(
          identity.id,
          "Duplicate job rows changed in Google Sheets. Refresh this date before saving.",
        );
      const at =
        found.length === 1
          ? 0
          : local.findIndex((app) => app.id === identity.id);
      const located = {
        ...identity,
        sheetTab: title,
        sheetRow: found[at],
        archived: title === context.names["Links - old"],
      };
      this.repo.updateApplicationLocation(located);
      this.trace(
        id,
        `moved job located at ${title}!${located.sheetRow}; identity-only lookup complete, no full-sheet sync`,
      );
      return located;
    }
    throw new CareerSheetIdentityError(
      identity.id,
      "This job moved or changed in Google Sheets. Refresh this date before saving.",
    );
  }
  private async applicationRanges(
    id: string,
    ranges: string[],
    render = "FORMATTED_VALUE",
  ): Promise<string[][][]> {
    const read = async (selected: string[]): Promise<string[][][]> => {
      const query = new URLSearchParams({
        valueRenderOption: render,
        fields: "valueRanges(values)",
      });
      for (const range of selected) query.append("ranges", range);
      try {
        const result = await this.google.request(
          id,
          this.url(id) + "/values:batchGet?" + query,
        );
        return selected.map((_, index) =>
          strings(result.valueRanges?.[index]?.values || []),
        );
      } catch (error) {
        if (
          selected.length < 2 ||
          !/API response exceeds/.test((error as Error).message)
        )
          throw error;
        const middle = Math.floor(selected.length / 2);
        return [
          ...(await read(selected.slice(0, middle))),
          ...(await read(selected.slice(middle))),
        ];
      }
    };
    const result: string[][][] = [];
    let chunk: string[] = [],
      bytes = 0;
    for (const range of ranges) {
      const size = encodeURIComponent(range).length + 8;
      if (chunk.length && (chunk.length >= 100 || bytes + size > 5000)) {
        result.push(...(await read(chunk)));
        chunk = [];
        bytes = 0;
      }
      chunk.push(range);
      bytes += size;
    }
    if (chunk.length) result.push(...(await read(chunk)));
    return result;
  }
  async fillDocumentContents(id: string, applicationIds: string[], includeLinks = false) {
    const prepared = [...new Set(applicationIds)].map(applicationId => {
      try {
        const row = this.repo.db.connection.prepare("SELECT data FROM career_documents WHERE profile_id=? AND application_id=? ORDER BY json_extract(data,'$.createdAt') DESC LIMIT 1").get(id, applicationId);
        if (!row) throw new Error("No saved resume and cover letter for this job. Generate documents first.");
        const document = JSON.parse(String(row.data));
        const values = [interviewResumeText(document.resumeHtml || ""), interviewResumeText(document.coverHtml || "")];
        if (values.some(value => !value)) throw new Error("Saved resume or cover letter is empty. Generate documents first.");
        if (values.some(value => value.length > 50000)) throw new Error("Document content exceeds Google Sheets' 50,000-character cell limit.");
        return { applicationId, values };
      } catch (error) {
        throw Object.assign(error as Error, { applicationId });
      }
    });
    if (!prepared.length) return;
    const context = await this.tabs(id);
    await this.ensureContentColumns(id);
    // Validate all row identities in bounded batches before writing any content.
    await this.updateApplications(id, prepared.map(item => this.repo.application(id, item.applicationId)), [], undefined, true, context);
    const data = prepared.map(item => {
      const app = this.repo.application(id, item.applicationId);
      return { range: quotedTab(app.sheetTab) + (includeLinks ? "!K" : "!M") + app.sheetRow + ":N" + app.sheetRow,
        values: [includeLinks ? [app.resumeUrl, app.coverUrl, ...item.values] : item.values] };
    });
    // write() caps each request at 200 jobs or 1.5 MB; readback is batched too.
    await this.write(id, data);
    const actual = await this.applicationRanges(id, data.map(item => item.range));
    for (const [index, item] of prepared.entries())
      if (data[index].values[0].some((value, i) => actual[index]?.[0]?.[i] !== value))
        throw Object.assign(new Error("Google Sheets did not confirm document contents. Retry filling contents."), { applicationId: item.applicationId });
  }
  async updateApplications(
    id: string,
    apps: CareerApplication[],
    fields: number[] = Array.from({ length: 14 }, (_, i) => i + 1),
    expected?: CareerApplication[],
    verifyBatch = false,
    existingContext?: Context,
  ) {
    if (!apps.length) return;
    // An intentional cell edit validates its row directly; a changed Drive revision
    // is not a reason to download the entire date before writing one field.
    const context = existingContext || await this.tabs(id);
    // Verified batches check live row identities and invalidate their cached ranges after writing.
    context.revision = verifyBatch ? "" : await this.version(id);
    const urlOnly = fields.length === 1 && fields[0] === 4;
    const identityOnly =
      (!expected && fields.every((column) => column >= 6)) || urlOnly;
    const identities = new Map<string, string[]>();
    const positionKey = (app: CareerApplication) =>
      app.sheetTab + ":" + app.sheetRow;
    if (verifyBatch && identityOnly) {
      const locations = apps.map((app) =>
        this.repo.application(id, app.id, true),
      );
      const rows = await this.applicationRanges(
        id,
        locations.map(
          (app) =>
            quotedTab(app.sheetTab) + "!B" + app.sheetRow + ":E" + app.sheetRow,
        ),
      );
      locations.forEach((app, index) =>
        identities.set(positionKey(app), ["", ...(rows[index][0] || [])]),
      );
    }
    const readRow = async (app: CareerApplication, fresh = false) => {
      if (!fresh && identities.has(positionKey(app)))
        return identities.get(positionKey(app))!;
      const values =
        (
          await this.range(
            id,
            app.sheetTab,
            app.sheetRow,
            app.sheetRow,
            identityOnly ? "B" : "A",
            identityOnly ? "E" : "O",
          )
        )[0] || [];
      return identityOnly ? ["", ...values] : values;
    };
    const data: { range: string; values: unknown[][] }[] = [];
    const statusTabs = new Set<string>();
    const identityIndexes = new Map<string, string[][]>();
    const expectedById = expected && new Map(expected.map(app => [app.id, app]));
    const profile = this.repo.profile(id);
    for (const app of apps) {
      let located = this.repo.application(id, app.id),
        identity = expectedById?.get(app.id) || located;
      let row = await readRow(located);
      if (
        [4, 10, 11].some(
          (column) => row[column] && !/^(https?|file):\/\//i.test(row[column]),
        ) ||
        (row[4] && normalizedJobUrl(row[4]) !== normalizedJobUrl(identity.url))
      )
        row = await this.resolveLinks(
          id,
          located.sheetTab,
          located.sheetRow,
          row,
        );
      const matches = () =>
        normalizedJobUrl(row[4] || "") === normalizedJobUrl(identity.url) &&
        (linkDate(row[1] || "") || this.today(id)) === identity.date &&
        (row[2]?.trim() || "Untitled job") === identity.title;
      if (!matches()) {
        this.trace(
          id,
          `job row ${located.sheetRow} identity mismatch during cell update (${normalizedJobUrl(row[4] || "") !== normalizedJobUrl(identity.url) ? "URL " : ""}${(linkDate(row[1] || "") || this.today(id)) !== identity.date ? "date " : ""}${(row[2]?.trim() || "Untitled job") !== identity.title ? "title" : ""}); locating row with B:E only`,
        );
        located = await this.locateEditedJob(id, identity, identityIndexes);
        row = await readRow(located, true);
        if (!row[1]) row[1] = located.date;
        if (
          [4, 10, 11].some(
            (column) =>
              row[column] && !/^(https?|file):\/\//i.test(row[column]),
          ) ||
          (row[4] &&
            normalizedJobUrl(row[4]) !== normalizedJobUrl(identity.url))
        )
          row = await this.resolveLinks(
            id,
            located.sheetTab,
            located.sheetRow,
            row,
          );
        if (!matches())
          throw new CareerSheetIdentityError(
            identity.id,
            "This job moved or changed in Google Sheets. Read the Sheet before saving.",
          );
      }
      if (!fields.length) continue;
      const values = applicationRow(app, 0, profile),
        old = expectedById?.get(app.id),
        oldValues = old
          ? applicationRow(old, 0, this.repo.profile(id))
          : undefined;
      for (const column of fields) {
        const equivalent = column === 8 ? sameChoice : equal;
        if (
          oldValues &&
          equal(values[column], oldValues[column]) &&
          !(urlOnly && verifyBatch)
        )
          continue;
        if (
          oldValues &&
          !equivalent(row[column], oldValues[column]) &&
          !equivalent(row[column], values[column])
        )
          throw new Error(
            "This job changed in Google Sheets. Refresh before saving to avoid overwriting it.",
          );
        if (column === 14 && app.generationStatus) statusTabs.add(located.sheetTab);
        data.push({
          range:
            quotedTab(located.sheetTab) +
            "!" +
            columnName(this.physicalColumn(id, located.sheetTab, column)) +
            located.sheetRow,
          values: [[values[column] ?? ""]],
        });
      }
    }
    if (urlOnly && verifyBatch && data.length) {
      for (let offset = 0; offset < data.length; offset += 100) {
        const requests = data.slice(offset, offset + 100).map((cell) => {
          const match = /^'((?:[^']|'')+)'!E(\d+)$/.exec(cell.range)!;
          return {
            updateCells: {
              start: {
                sheetId: this.property(id, match[1].replace(/''/g, "'"))
                  .sheetId,
                rowIndex: Number(match[2]) - 1,
                columnIndex: 4,
              },
              rows: [
                {
                  values: [
                    {
                      userEnteredValue: {
                        formulaValue: `=HYPERLINK("${String(cell.values[0][0]).replace(/"/g, '""')}")`,
                      },
                      textFormatRuns: [],
                      userEnteredFormat: {
                        hyperlinkDisplayType: "LINKED",
                        textFormat: {},
                      },
                    },
                  ],
                },
              ],
              fields:
                "userEnteredValue,textFormatRuns,userEnteredFormat.textFormat.link,userEnteredFormat.hyperlinkDisplayType",
            },
          };
        });
        await this.google.request(id, this.url(id) + ":batchUpdate", "POST", {
          requests,
        });
      }
      this.cache.invalidate(id, this.sheet(id), [
        ...new Set(apps.map((app) => app.sheetTab)),
      ]);
      this.changedLocally(id, [context.names.Overview]);
    } else {
      await this.wrapStatusColumns(id, statusTabs);
      await this.write(id, data);
    }
    if (urlOnly && verifyBatch && data.length) {
      for (let offset = 0; offset < data.length; offset += 50) {
        const batch = data.slice(offset, offset + 50);
        const result = await this.google.request(
          id,
          this.url(id) +
            "?includeGridData=true&" +
            batch
              .map((cell) => "ranges=" + encodeURIComponent(cell.range))
              .join("&") +
            "&fields=sheets(properties.title,data(startRow,rowData.values(hyperlink,effectiveValue.errorValue)))",
        );
        const targets = new Map<string, string>();
        for (const sheet of result.sheets || [])
          for (const block of sheet.data || [])
            for (const [index, row] of (block.rowData || []).entries()) {
              const cell = row.values?.[0];
              if (cell?.hyperlink && !cell.effectiveValue?.errorValue)
                targets.set(
                  quotedTab(sheet.properties.title) +
                    "!E" +
                    ((block.startRow || 0) + index + 1),
                  cell.hyperlink,
                );
            }
        if (batch.some((cell) => targets.get(cell.range) !== cell.values[0][0]))
          throw new Error(
            "Google Sheets did not confirm clickable application links. Run Clean URLs again to repair them.",
          );
      }
    } else if (verifyBatch && data.length) {
      const actual = await this.applicationRanges(
        id,
        data.map((cell) => cell.range),
      );
      if (
        data.some(
          (cell, index) =>
            !equal(actual[index]?.[0]?.[0] ?? "", cell.values[0][0] ?? ""),
        )
      )
        throw new Error(
          "Google Sheets did not confirm the generated results. Results are saved locally; retry syncing.",
        );
    }
    if (!fields.length) return;
    for (const app of apps) {
      const location = this.repo.application(id, app.id);
      const keys: Record<number, (keyof CareerApplication)[]> = {
        1: ["date"],
        2: ["title"],
        3: ["company"],
        4: ["url"],
        5: ["description"],
        6: ["stack"],
        7: [
          "salaryText",
          "salaryCurrency",
          "salaryMin",
          "salaryMax",
          "salaryPeriod",
          "salarySource",
          "salaryExplanation",
        ],
        8: ["status"],
        9: ["comment"],
        10: ["resumeUrl"],
        11: ["coverUrl"],
        12: ["lastRunAt"],
        13: ["error"],
        14: ["processingStatus", "generationStatus"],
      };
      const patch = Object.fromEntries(
        fields.flatMap((column) =>
          (keys[column] || []).map((key) => [key, app[key]]),
        ),
      );
      this.repo.saveApplication({
        ...(fields.length === 14 ? app : location),
        ...patch,
        sheetTab: location.sheetTab,
        sheetRow: location.sheetRow,
        archived: location.archived,
      });
    }
  }
  private async wrapStatusColumns(id: string, titles: ReadonlySet<string>) {
    const columns = [...titles].map(title => {
      const sheetId = this.property(id, title).sheetId;
      const column = this.physicalColumn(id, title, 14);
      return {sheetId, column, key: `${this.sheet(id)}:${sheetId}:${column}`};
    }).filter(({key}) => !this.wrappedStatusColumns.has(key));
    if (!columns.length) return;
    await this.google.request(id, this.url(id) + ":batchUpdate", "POST", {
      requests: columns.map(({sheetId, column}) => ({
        repeatCell: {
          range: {sheetId, startRowIndex: 1, startColumnIndex: column, endColumnIndex: column + 1},
          cell: {userEnteredFormat: {wrapStrategy: "WRAP"}},
          fields: "userEnteredFormat.wrapStrategy",
        },
      })),
    });
    for (const {key} of columns) this.wrappedStatusColumns.add(key);
  }
  async existingJobLinkUrls(id: string) {
    const { names } = await this.tabs(id, false, false);
    const known = new Set<string>();
    const read = async (title: string, first: number, last: number): Promise<void> => {
      const query = new URLSearchParams({
        includeGridData: "true",
        ranges: quotedTab(title) + "!E" + first + ":E" + last,
        fields: "sheets.data.rowData.values(formattedValue,hyperlink,textFormatRuns.format.link.uri,userEnteredValue.formulaValue)",
      });
      let result;
      try { result = await this.google.request(id, this.url(id) + "?" + query); }
      catch (error) {
        if (first === last || !/API response exceeds/.test((error as Error).message)) throw error;
        const middle = Math.floor((first + last) / 2);
        await read(title, first, middle);
        await read(title, middle + 1, last);
        return;
      }
      for (const sheet of result.sheets ?? []) {
        for (const block of sheet.data ?? []) {
          for (const row of block.rowData ?? []) {
            const cell = row.values?.[0];
            const url = (cell?.hyperlink ||
              cell?.textFormatRuns?.find((run: { format?: { link?: { uri?: string } } }) => run.format?.link?.uri)?.format.link.uri ||
              /^=HYPERLINK\(\s*"([^"]+)"/i.exec(cell?.userEnteredValue?.formulaValue ?? "")?.[1] ||
              cell?.formattedValue || "").trim();
            if (isHttpsJobLink(url)) known.add(normalizedJobUrl(url));
          }
        }
      }
    };
    for (const title of [names.Links, names["Links - old"]].filter(Boolean)) {
      await read(title, 1, this.property(id, title)?.gridProperties?.rowCount || 1000);
    }
    return known;
  }
  async append(id: string, apps: CareerApplication[]) {
    this.duplicateImports.set(id, []);
    if (!apps.length) return 0;
    let context = await this.tabs(id);
    if (context.contentTabs?.size) await this.ensureContentColumns(id);
    context.revision = await this.version(id);
    if (!context.names["Links - old"]) {
      await this.ensureArchive(id, 0);
      context = this.context(id);
    }
    const indices = new Map<string, string[][]>();
    const cutoff = this.archiveCutoff(id);
    const targetTabs = new Set(
      apps.map((app) =>
        app.date < cutoff ? context.names["Links - old"] : context.names.Links,
      ),
    );
    // The current tab also supplies the style template when adding to an empty archive.
    if (targetTabs.has(context.names["Links - old"]))
      targetTabs.add(context.names.Links);
    for (const title of targetTabs) {
      const count = this.property(id, title)?.gridProperties?.rowCount || 1000,
        index: string[][] = [];
      for (let start = 1; start <= count; start += 4000) {
        const block = await this.range(
          id,
          title,
          start,
          Math.min(count, start + 3999),
          "A",
          "E",
        );
        for (let k = 0; k < block.length; k++) index.push(block[k] || []);
        if (block.length < Math.min(4000, count - start + 1)) break;
      }
      while (index.length && !index.at(-1)?.some(Boolean)) index.pop();
      indices.set(title, index);
    }
    const pending = apps;
    for (const date of [...new Set(pending.map((a) => a.date))].sort()) {
      const title =
        date < cutoff ? context.names["Links - old"] : context.names.Links;
      const index = indices.get(title)!;
      const dated = index
        .map((row, i) => ({
          date:
            linkDate(row[1] || "") || (!row[4] ? linkDate(row[2] || "") : ""),
          i,
        }))
        .filter((v) => v.date);
      const same = dated.filter((v) => v.date === date),
        distinct = [...new Set(dated.map((v) => v.date))];
      const ascending = distinct.length < 2 || distinct[0] < distinct.at(-1)!;
      const next = dated.find((v) =>
        ascending ? v.date > date : v.date < date,
      );
      const property = this.property(id, title),
        sheetId = property.sheetId;
      let column = property.gridProperties?.columnCount || 26,
        lastColumn = "";
      while (column > 0) {
        column--;
        lastColumn = String.fromCharCode(65 + (column % 26)) + lastColumn;
        column = Math.floor(column / 26);
      }
      // Deleting yesterday's values can leave a gap before an existing date
      // separator. Verify the entire gap, including formulas/extra columns,
      // before reusing it or moving the existing section up atomically.
      const sectionStart = same.length
        ? (!index[same[0].i]?.[4] ? same[0].i : undefined)
        : next?.i;
      let gapStart = sectionStart;
      if (gapStart !== undefined) {
        while (gapStart > 1 && !(index[gapStart - 1] || []).some(Boolean))
          gapStart--;
        if (gapStart < sectionStart!) {
          const checkedStart = gapStart;
          const checked = await this.range(
            id, title, checkedStart + 1, sectionStart!, "A", lastColumn, "FORMULA",
          );
          checked.forEach((row, i) => {
            // Keep occupied rows; only the empty suffix adjoining the section
            // is available. FORMULA preserves even formulas displaying blank.
            if (row.some(value => String(value ?? "") !== ""))
              gapStart = checkedStart + i + 1;
          });
        }
      }
      const compactRows = same.length && sectionStart !== undefined
        ? sectionStart - gapStart! : 0;
      if (compactRows) {
        index.splice(gapStart!, compactRows);
        for (const entry of dated)
          if (entry.i >= sectionStart!) entry.i -= compactRows;
      }
      const at = same.length
        ? same.at(-1)!.i + 1
        : (gapStart ?? Math.max(1, index.length));
      const day = pending.filter((a) => a.date === date),
        existingRows = index.filter(
          (row) => linkDate(row[1] || "") === date && row[4],
        ),
        existingCount = Math.max(
          existingRows.length,
          ...existingRows.map((row) => Number(row[0]) || 0),
        );
      const rows: unknown[][] = [
        ...(!same.length
          ? [
              Array.from({ length: 15 }, (_, c) =>
                c === 2 ? displayDate(date) : "",
              ),
            ]
          : []),
        ...day.map((app, n) =>
          applicationRow(app, existingCount + n, this.repo.profile(id)).slice(
            0,
            15,
          ),
        ),
      ];
      const gridRows = (property.gridProperties?.rowCount || 1000) - compactRows;
      const desired = rows.length;
      let possible = 0;
      while (
        at + possible < gridRows &&
        possible < desired + 10 &&
        !(index[at + possible] || []).some(Boolean)
      )
        possible++;
      let blankRows = 0;
      if (possible) {
        const checked = await this.range(
          id,
          title,
          at + compactRows + 1,
          at + compactRows + possible,
          "A",
          lastColumn,
          "FORMULA",
        );
        for (let i = 0; i < possible; i++) {
          if ((checked[i] || []).some((value) => String(value ?? "") !== ""))
            break;
          blankRows++;
        }
      }
      const insertionAt = at + blankRows;
      const spareRows = blankRows < desired && insertionAt >= gridRows ? 10 : 0;
      const extraRows =
        blankRows < desired ? desired + spareRows - blankRows : 0;
      let offset = 0;
      while (offset < rows.length) {
        const chunk: unknown[][] = [];
        let bytes = 0;
        while (offset + chunk.length < rows.length && chunk.length < 100) {
          const row = rows[offset + chunk.length],
            size = Buffer.byteLength(JSON.stringify(row));
          if (chunk.length && bytes + size > 700000) break;
          chunk.push(row);
          bytes += size;
        }
        const position = at + offset;
        const formatting: any[] = [];
        const copyStyle = (
          sourceTitle: string,
          sourceRow: number,
          destination: number,
          length: number,
        ) => {
          const sourceSheet = this.property(id, sourceTitle).sheetId;
          const shifted =
            sourceSheet === sheetId && offset === 0 && sourceRow >= insertionAt
              ? sourceRow + extraRows
              : sourceRow;
          for (const pasteType of ["PASTE_FORMAT", "PASTE_DATA_VALIDATION"])
            formatting.push({
              copyPaste: {
                source: {
                  sheetId: sourceSheet,
                  startRowIndex: shifted,
                  endRowIndex: shifted + 1,
                  startColumnIndex: 0,
                  endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
                },
                destination: {
                  sheetId,
                  startRowIndex: destination,
                  endRowIndex: destination + length,
                  startColumnIndex: 0,
                  endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
                },
                pasteType,
              },
            });
        };
        const newSeparator = !same.length && offset === 0;
        if (newSeparator) {
          // A date-only row is a template, whether its legacy date is in B or C.
          const templateTitle = [
            title,
            context.names.Links,
            context.names["Links - old"],
          ].find((t) =>
            (indices.get(t) || []).some(
              (r) => !r[4] && (linkDate(r[2] || "") || linkDate(r[1] || "")),
            ),
          );
          if (templateTitle)
            copyStyle(
              templateTitle,
              indices
                .get(templateTitle)!
                .findIndex(
                  (r) =>
                    !r[4] && !!(linkDate(r[2] || "") || linkDate(r[1] || "")),
                ),
              position,
              1,
            );
          else
            formatting.push({
              repeatCell: {
                range: {
                  sheetId,
                  startRowIndex: position,
                  endRowIndex: position + 1,
                  startColumnIndex: 0,
                  endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.259, green: 0.522, blue: 0.957 },
                    textFormat: {
                      bold: true,
                      foregroundColor: { red: 0, green: 0, blue: 0 },
                    },
                    horizontalAlignment: "RIGHT",
                  },
                },
                fields: "userEnteredFormat",
              },
            });
        }
        const marked = new Set(
          this.applications(id, true)
            .filter((a) => a.excluded)
            .map((a) => normalizedJobUrl(a.url)),
        );
        const jobTemplate = index.findIndex(
          (r) =>
            !!r[4] &&
            !!linkDate(r[1] || "") &&
            !marked.has(normalizedJobUrl(r[4])),
        );
        const jobStart = position + (newSeparator ? 1 : 0);
        if (jobTemplate >= 0 && jobStart < position + chunk.length)
          copyStyle(
            title,
            jobTemplate,
            jobStart,
            position + chunk.length - jobStart,
          );
        if (jobStart < position + chunk.length)
          formatting.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: jobStart,
                endRowIndex: position + chunk.length,
                startColumnIndex: 0,
                endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
              },
              cell: {
                userEnteredFormat: { textFormat: { strikethrough: false } },
              },
              fields:
                "userEnteredFormat.backgroundColor,userEnteredFormat.backgroundColorStyle,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.foregroundColorStyle,userEnteredFormat.textFormat.strikethrough",
            },
          });
        if (offset === 0 && spareRows) {
          const spareStart = at + rows.length;
          if (jobTemplate >= 0)
            copyStyle(title, jobTemplate, spareStart, spareRows);
          formatting.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: spareStart,
                endRowIndex: spareStart + spareRows,
                startColumnIndex: 0,
                endColumnIndex: this.context(id).contentTabs?.size ? 17 : 15,
              },
              cell: {
                userEnteredFormat: { textFormat: { strikethrough: false } },
              },
              fields:
                "userEnteredFormat.backgroundColor,userEnteredFormat.backgroundColorStyle,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.foregroundColorStyle,userEnteredFormat.textFormat.strikethrough",
            },
          });
        }
        for (let i = newSeparator ? 1 : 0; i < chunk.length; i++) {
          const app = day[offset + i - (same.length ? 0 : 1)];
          if (app?.excluded)
            formatting.push({
              repeatCell: {
                range: {
                  sheetId,
                  startRowIndex: position + i,
                  endRowIndex: position + i + 1,
                  startColumnIndex: 4,
                  endColumnIndex: 5,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.96, green: 0.8, blue: 0.8 },
                  },
                },
                fields: "userEnteredFormat.backgroundColor",
              },
            });
        }
        const numbering: unknown[] = [];
        if (offset + chunk.length === rows.length) {
          const projected = index.map((row) => [...row]);
          if (offset === 0 && extraRows) {
            while (projected.length < insertionAt) projected.push([]);
            projected.splice(
              insertionAt,
              0,
              ...Array.from({ length: extraRows }, () => []),
            );
          }
          while (projected.length < position + chunk.length) projected.push([]);
          chunk.forEach((row, i) => {
            projected[position + i] = row.map(String).slice(0, 5);
          });
          numbering.push(
            ...renumberRequests(projected, new Set([date]), sheetId),
          );
        }
        await this.google.request(
          id,
          this.url(id) + ":batchUpdate",
          "POST",
          {
            requests: [
              ...(offset === 0 && compactRows ? [{
                deleteDimension: { range: {
                  sheetId, dimension: "ROWS", startIndex: gapStart,
                  endIndex: sectionStart,
                } },
              }] : []),
              ...(offset === 0 && extraRows
                ? [
                    insertionAt >= gridRows
                      ? {
                          appendDimension: {
                            sheetId,
                            dimension: "ROWS",
                            length: extraRows,
                          },
                        }
                      : {
                          insertDimension: {
                            range: {
                              sheetId,
                              dimension: "ROWS",
                              startIndex: insertionAt,
                              endIndex: insertionAt + extraRows,
                            },
                            inheritFromBefore: insertionAt > 1,
                          },
                        },
                  ]
                : []),
              ...formatting,
              {
                updateCells: {
                  start: { sheetId, rowIndex: position, columnIndex: 0 },
                  rows: chunk.map((row) => ({
                    values: this.physicalRow(id, title, row).map((v) => ({
                      userEnteredValue:
                        typeof v === "number"
                          ? { numberValue: v }
                          : { stringValue: String(v ?? "") },
                    })),
                  })),
                  fields: "userEnteredValue",
                },
              },
              ...numbering,
            ],
          },
          false,
        );
        if (offset === 0 && extraRows) {
          while (index.length < insertionAt) index.push([]);
          index.splice(
            insertionAt,
            0,
            ...Array.from({ length: extraRows }, () => []),
          );
        }
        if (offset === 0 && (compactRows || extraRows))
          property.gridProperties.rowCount = gridRows + extraRows;
        while (index.length < position + chunk.length) index.push([]);
        chunk.forEach((row, i) => {
          index[position + i] = row.map(String).slice(0, 5);
        });
        this.changedLocally(id, [title, context.names.Overview]);
        {
          const changes: (() => void)[] = [];
          const previous = this.applications(id, true);
          const inserted = day.slice(
            Math.max(0, offset - (same.length ? 0 : 1)),
            offset + chunk.length - (same.length ? 0 : 1),
          );
          const all = [...previous, ...inserted];
          const locations = this.bind(
            index,
            all.filter((a) => !a.sheetTab || a.sheetTab === title),
            title,
          );
          const byId = new Map(all.map((a) => [a.id, a]));
          const insertedIds = new Set(inserted.map((a) => a.id));
          for (const binding of locations) {
            const app = byId.get(binding.id)!;
            if (
              insertedIds.has(app.id) ||
              app.sheetRow !== binding.row ||
              app.sheetTab !== title
            ) {
              const located = {
                ...app,
                sheetTab: title,
                sheetRow: binding.row,
                archived: title === context.names["Links - old"],
              };
              if (insertedIds.has(app.id))
                changes.push(() => this.repo.saveApplication(located));
              else
                changes.push(() =>
                  this.repo.updateApplicationLocation(located),
                );
            }
          }
          await this.writeCacheChanges(changes);
          const summary = this.summary(id);
          const ids = new Set([
            ...(summary?.applicationIds || []),
            ...inserted.map((a) => a.id),
          ]);
          const retained = all.filter((a) => ids.has(a.id));
          this.store(id, {
            ...summary,
            titles: context.names,
            overview: summary?.overview || [],
            applicationIds: [...ids],
            sourceSheetId: this.sheet(id),
            loadedAt: Date.now(),
            redCount: retained.filter((a) => a.excluded).length,
            commonDiffers: summary?.commonDiffers || false,
            currentCount: retained.filter((a) =>
              a.sheetTab ? !a.archived : title !== context.names["Links - old"],
            ).length,
            archivedCount: retained.filter((a) =>
              a.sheetTab ? a.archived : title === context.names["Links - old"],
            ).length,
          });
        }
        offset += chunk.length;
      }
    }
    return pending.length;
  }
  /** Read only effective formatting for the dates affected by a clipboard insertion. */
  async refreshFormatting(id: string, copiedJobs: string[]) {
    const selected = new Set(copiedJobs),
      apps = this.applications(id, true);
    const dates = new Set(
      apps.filter((app) => selected.has(app.id)).map((app) => app.date),
    );
    const targets = apps.filter((app) => dates.has(app.date));
    if (!targets.length) return [];
    await this.tabs(id);
    const changes: CareerApplication[] = [];
    const indexes = new Map<string, string[][]>();
    let staleRows = 0;
    for (const title of new Set(targets.map((app) => app.sheetTab))) {
      const jobs = targets
        .filter((app) => app.sheetTab === title)
        .sort((a, b) => a.sheetRow - b.sheetRow);
      const spans: { start: number; end: number }[] = [];
      for (const app of jobs) {
        const previous = spans.at(-1);
        if (
          previous &&
          app.sheetRow - previous.end <= 32 &&
          app.sheetRow - previous.start < 128
        )
          previous.end = app.sheetRow;
        else spans.push({ start: app.sheetRow, end: app.sheetRow });
      }
      const red = new Set<number>(),
        links = new Map<number, Map<number, string>>(),
        identities = new Map<number, string[]>();
      for (const span of spans)
        for (const row of await this.redBlock(
          id,
          title,
          span.start,
          span.end,
          links,
          undefined,
          identities,
        ))
          red.add(row);
      for (const app of jobs) {
        const matches = (candidate: CareerApplication, inheritedDate = false) => {
          const values = identities.get(candidate.sheetRow) || [];
          const url = links.get(candidate.sheetRow)?.get(4) || values[3] || "";
          return (linkDate(values[0] || "") || (inheritedDate && !values[0]?.trim() ? candidate.date : "")) === candidate.date &&
            (values[1]?.trim() || "Untitled job") === candidate.title.trim() &&
            (values[2]?.trim() || "To review") === candidate.company.trim() &&
            normalizedJobUrl(url) === normalizedJobUrl(candidate.url);
        };
        let located = app;
        if (!matches(app)) {
          // Clipboard copying and workflow cleanup can move rows before this delayed read.
          // Locate by identity using B:E, then verify fresh formatting at the new position.
          try {
            located = await this.locateEditedJob(id, app, indexes);
            identities.delete(located.sheetRow);
            links.delete(located.sheetRow);
            const marked = await this.redBlock(id, located.sheetTab, located.sheetRow, located.sheetRow, links, undefined, identities);
            if (marked.includes(located.sheetRow)) red.add(located.sheetRow);
            else red.delete(located.sheetRow);
            if (!matches(located, true))
              throw new CareerSheetIdentityError(app.id, "Job rows moved again while refreshing formatting.");
          } catch (error) {
            if ((error as { code?: string }).code !== "SHEET_JOB_IDENTITY") throw error;
            // This delayed, read-only update may outlive workflow cleanup or edits.
            // Keep stale markers unchanged; normal date sync reconciles changed jobs.
            staleRows++;
            this.trace(id, `clipboard formatting refresh: skipped stale job ${app.id} at ${app.sheetTab}!${app.sheetRow}; ${(error as Error).message}`);
            continue;
          }
        }
        if (app.excluded !== red.has(located.sheetRow))
          changes.push({ ...located, excluded: red.has(located.sheetRow) });
      }
    }
    await this.writeCacheChanges(
      changes.map((app) => () => this.repo.updateApplicationLocation(app)),
    );
    const summary = this.summary(id);
    if (summary) {
      const flags = new Map(changes.map((app) => [app.id, app.excluded]));
      this.store(id, {
        ...summary,
        redCount: apps.filter((app) => flags.get(app.id) ?? app.excluded)
          .length,
      });
    }
    this.trace(
      id,
      `clipboard formatting refresh: ${targets.length} date rows checked, ${changes.length} red markers changed, ${staleRows} stale rows skipped; no job descriptions downloaded`,
    );
    return changes.map((app) => ({
      id: app.id,
      excluded: app.excluded,
      updatedAt: Date.now(),
    }));
  }
  async readInfo(id: string, fresh = false) {
    if (fresh) {
      const { names } = await this.editorContext(id);
      return (await this.values(id, names.Info, "A:B")).map((row) => [
        row[0] || "",
        row[1] || "",
      ]);
    }
    const saved = this.cache.editor(id, this.sheet(id), "Info");
    if (saved) return saved.map((row) => [row[0] || "", row[1] || ""]);
    const summary = this.summary(id);
    const cached =
      summary &&
      (summary.tabRevisions?.Info || summary.revision) &&
      summary.sourceSheetId === this.sheet(id)
        ? this.cache.values(
            id,
            this.sheet(id),
            summary.titles.Info,
            "values:A:B",
            summary.tabRevisions?.Info || summary.revision || "",
          )
        : undefined;
    if (cached) {
      this.cache.saveEditor(id, this.sheet(id), "Info", cached);
      return cached.map((row) => [row[0] || "", row[1] || ""]);
    }
    const { names } = await this.editorContext(id);
    return (await this.values(id, names.Info, "A:B")).map((row) => [
      row[0] || "",
      row[1] || "",
    ]);
  }
  async writeInfo(
    id: string,
    rows: string[][],
    expected: string[][],
    birthdayFormat = this.repo.profile(id).birthdaySyncFormat,
  ) {
    rows = rows.map((row) => {
      const label = (row[0] || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      return [
        row[0],
        label === "ssn" || label === "ssnlast4"
          ? ssnLastFour(row[1] || "")
          : label === "dob" || label === "dateofbirth"
            ? birthdayForSheet(row[1] || "", birthdayFormat)
            : row[1] || "",
      ];
    });
    const { names } = await this.editorContext(id),
      current = (await this.values(id, names.Info, "A:B")).map((row) => [
        row[0] || "",
        row[1] || "",
      ]);
    if (JSON.stringify(current) !== JSON.stringify(expected))
      throw new Error(
        "Info changed in Google Sheets. Refresh Info before saving.",
      );
    if (rows.length < current.length)
      throw new Error(
        "Keep the existing Info rows and labels. Clear a value to remove it.",
      );
    const data: { range: string; values: unknown[][] }[] = [];
    for (let index = 0; index < rows.length; index++) {
      if (index < current.length) {
        if (!equal(rows[index][0], current[index][0]))
          throw new Error("Existing Info labels cannot be renamed.");
        if (!equal(rows[index][1], current[index][1]))
          data.push({
            range: quotedTab(names.Info) + "!B" + (index + 1),
            values: [[rows[index][1] || ""]],
          });
      } else if (rows[index][0]?.trim())
        data.push({
          range:
            quotedTab(names.Info) + "!A" + (index + 1) + ":B" + (index + 1),
          values: [[rows[index][0], rows[index][1] || ""]],
        });
    }
    await this.write(id, data);
    await this.refreshProfileFields(id, "Info");
    if (data.length) this.options.infoSynced?.(id, data.length);
  }
  async syncConfiguredInfo(id:string,profile:CareerProfile,secret:PrivateProfile,previous:CareerProfile){
    const context=await this.editorContext(id), title=context.names.Info;
    const current=((await this.google.request(id,this.url(id)+"/values/"+encodeURIComponent(quotedTab(title)+"!A:B")+"?valueRenderOption=FORMULA")).values||[]).map((row:unknown[])=>[String(row[0]??""),String(row[1]??"")]);
    while(current.length>1&&current.at(-1).every((value:string)=>!value))current.pop();
    const rows=configuredInfoRows(profile,secret,previous,current);
    if(JSON.stringify(rows)===JSON.stringify(current)){this.cache.saveEditor(id,this.sheet(id),"Info",rows);return;}
    const before=context.revision,latest=await this.version(id);
    if(before&&latest&&before!==latest)throw new Error("Info changed in Google Sheets while preparing field changes. Retry saving.");
    const sheet=context.metadata.sheets.find((s:any)=>s.properties.title===title).properties;
    const length=Math.max(rows.length,current.length);
    if(length>(sheet.gridProperties?.rowCount||0))await this.google.request(id,this.url(id)+":batchUpdate","POST",{requests:[{appendDimension:{sheetId:sheet.sheetId,dimension:"ROWS",length:length-(sheet.gridProperties?.rowCount||0)}}]});
    const padded=Array.from({length},(_,i)=>rows[i]||["",""]);
    // User/profile data is always RAW. Preserve formulas only from pre-existing,
    // unmanaged Info rows, never from newly typed profile values.
    const formulaRows=new Map<number,string>();
    const managed=new Set(getProfileFields(profile).filter(f=>f.sync).map(f=>normalizeInfoLabel(f.sheetLabel||f.label)));
    for(let i=0;i<rows.length;i++)if(!managed.has(normalizeInfoLabel(rows[i][0]))&&current.some((r:string[])=>r[0]===rows[i][0]&&r[1]===rows[i][1])&&String(rows[i][1]).startsWith("="))formulaRows.set(i,rows[i][1]);
    await this.write(id,[{range:quotedTab(title)+"!A1:B"+length,values:padded}]);
    if(formulaRows.size)await this.google.request(id,this.url(id)+"/values:batchUpdate","POST",{valueInputOption:"USER_ENTERED",data:[...formulaRows].map(([index,formula])=>({range:quotedTab(title)+"!B"+(index+1),values:[[formula]]}))});
    this.cache.saveEditor(id,this.sheet(id),"Info",rows);
    const changed = padded.filter((row, i) => !equal(row[0], current[i]?.[0]) || !equal(row[1], current[i]?.[1])).length;
    if (changed) this.options.infoSynced?.(id, changed);
  }
  async readBlacklist(id: string) {
    const saved = this.cache.editor(id, this.sheet(id), "Blacklist");
    if (saved) return saved;
    const summary = this.summary(id);
    const cached =
      summary &&
      (summary.tabRevisions?.Blacklist || summary.revision) &&
      summary.sourceSheetId === this.sheet(id)
        ? this.cache.values(
            id,
            this.sheet(id),
            summary.titles.Blacklist,
            "values:A:F",
            summary.tabRevisions?.Blacklist || summary.revision || "",
          )
        : undefined;
    if (cached) {
      this.cache.saveEditor(id, this.sheet(id), "Blacklist", cached);
      return cached;
    }
    await this.readIsolatedTab(id, "Blacklist");
    return this.cache.editor(id, this.sheet(id), "Blacklist") || [];
  }
  private blacklistCompanyNamedRanges(id: string): any[] {
    const context = this.context(id);
    const property = this.property(id, context.names.Blacklist);
    return (context.metadata.namedRanges || []).filter((named: any) => {
      const range = named.range;
      return named.namedRangeId && range?.sheetId === property.sheetId &&
        (range.startRowIndex || 0) <= 2 &&
        (range.endRowIndex === undefined || range.endRowIndex > 2) &&
        (range.startColumnIndex || 0) >= 0 && range.endColumnIndex <= 3 &&
        range.endColumnIndex > (range.startColumnIndex || 0);
    });
  }
  /** Company-list names stay valid as either the list or sheet grid grows. */
  private async prepareBlacklistWrite(id: string, neededRows: number) {
    const context = this.context(id);
    const property = this.property(id, context.names.Blacklist);
    const namedRanges = this.blacklistCompanyNamedRanges(id)
      .filter(named => named.range.endRowIndex !== undefined);
    const requests: unknown[] = [];
    if (neededRows > property.gridProperties.rowCount)
      requests.push({ appendDimension: {
        sheetId: property.sheetId, dimension: "ROWS",
        length: neededRows - property.gridProperties.rowCount,
      } });
    for (const named of namedRanges) {
      const range = { ...named.range };
      delete range.endRowIndex;
      requests.push({ updateNamedRange: {
        namedRange: { namedRangeId: named.namedRangeId, range }, fields: "range",
      } });
    }
    if (!requests.length) return;
    await this.google.request(id, this.url(id) + ":batchUpdate", "POST", { requests });
    property.gridProperties.rowCount = Math.max(property.gridProperties.rowCount, neededRows);
    for (const named of namedRanges) delete named.range.endRowIndex;
  }
  /** Reset dependent rules after values/names are committed, like saving them in Sheets. */
  private async refreshBlacklistFormatting(id: string) {
    const names = new Set(this.blacklistCompanyNamedRanges(id)
      .filter(named => typeof named.name === "string")
      .map(named => named.name.toLowerCase()));
    if (!names.size) return;
    try {
      // Fetch current rules after the write so we preserve their latest formulas,
      // formatting, apply-to ranges and priority rather than using an old snapshot.
      const metadata = await this.google.request(id, this.url(id) +
        "?fields=sheets(properties(sheetId,title),conditionalFormats)");
      const requests: unknown[] = [], titles: string[] = [];
      for (const sheet of metadata.sheets || []) {
        (sheet.conditionalFormats || []).forEach((rule: any, index: number) => {
          if (rule.booleanRule?.condition?.type !== "CUSTOM_FORMULA") return;
          const referencesCompanyList = (rule.booleanRule.condition.values || [])
            .some((value: any) => typeof value.userEnteredValue === "string" &&
              (value.userEnteredValue.match(/[\p{L}\p{N}_.]+/gu) || [])
                .some((token: string) => names.has(token.toLowerCase())));
          if (!referencesCompanyList) return;
          // Each pair restores the original index before handling the next rule.
          // The atomic batch never exposes a sheet with the rule missing.
          requests.push(
            { deleteConditionalFormatRule: { sheetId: sheet.properties.sheetId, index } },
            { addConditionalFormatRule: { rule, index } },
          );
          titles.push(sheet.properties.title);
        });
      }
      if (!requests.length) return;
      await this.google.request(id, this.url(id) + ":batchUpdate", "POST", { requests }, false);
      this.changedLocally(id, [...new Set(titles)]);
      this.trace(id, `reapplied ${requests.length / 2} conditional formatting rules referencing company named ranges`);
    } catch (error) {
      throw new Error("Blacklist saved, but refreshing its conditional formatting failed: " + (error as Error).message);
    }
  }
  async writeBlacklist(id: string, rows: string[][], expected: string[][]) {
    const { names } = await this.editorContext(id, true),
      current = await this.values(id, names.Blacklist, "A:F");

    const data: { range: string; values: unknown[][] }[] = [];
    for (let index = 2; index < Math.max(rows.length, expected.length); index++)
      for (const column of [2, 4, 5])
        if (!equal(rows[index]?.[column], expected[index]?.[column])) {
          if (!equal(current[index]?.[column], expected[index]?.[column]))
            throw new Error(
              "Blacklist changed in Google Sheets. Refresh before saving.",
            );
          data.push({
            range:
              quotedTab(names.Blacklist) +
              "!" +
              String.fromCharCode(65 + column) +
              (index + 1),
            values: [[rows[index]?.[column] || ""]],
          });
        }
    await this.prepareBlacklistWrite(id, data.length ? rows.length : 0);
    await this.write(id, data);
    await this.refreshProfileFields(id, "Blacklist");
    await this.refreshBlacklistFormatting(id);
  }
  async writeCommon(id: string, companies: string[], temporary?: string[]) {
    companies = uniqueCompanies(companies);
    if (temporary !== undefined) temporary = uniqueCompanies(temporary);
    this.repo.setGlobalBlacklist(companies);
    if (temporary !== undefined)
      this.repo.setCommonTemporaryBlacklist(temporary);
    const { names } = await this.editorContext(id, true);
    // Read only existing A/B extent to clear removed entries; never import shared values.
    const rows = await this.range(
      id,
      names.Blacklist,
      1,
      this.property(id, names.Blacklist)?.gridProperties?.rowCount || 1000,
      "A",
      "B",
    );
    const count = Math.max(
      rows.length - 2,
      companies.length,
      temporary?.length || 0,
    );
    await this.prepareBlacklistWrite(id, count + 2);
    const data: { range: string; values: unknown[][] }[] = [];
    if (count) {
      data.push({
        range: quotedTab(names.Blacklist) + "!A3:A" + (count + 2),
        values: Array.from({ length: count }, (_, i) => [companies[i] || ""]),
      });
      if (temporary !== undefined)
        data.push({
          range: quotedTab(names.Blacklist) + "!B3:B" + (count + 2),
          values: Array.from({ length: count }, (_, i) => [temporary[i] || ""]),
        });
    }
    await this.write(id, data);
    const editor = this.cache.editor(id, this.sheet(id), "Blacklist");
    if (editor) {
      for (let i = 0; i < Math.max(count, editor.length - 2); i++) {
        editor[i + 2] ??= [];
        editor[i + 2][0] = companies[i] || "";
        if (temporary !== undefined) editor[i + 2][1] = temporary[i] || "";
      }
      this.cache.saveEditor(id, this.sheet(id), "Blacklist", editor);
    }
    await this.refreshBlacklistFormatting(id);
  }

  async removeWorkflowRed(id: string, ids: string[], progress?: (stage: string) => void) {
    const targets = this.applications(id, true, undefined, ids);
    if (!targets.length) return 0;
    const remove = () => this.remove(id, ids, true, progress);
    if (targets.some(app => app.excluded || !app.sheetTab || app.sheetRow < 2)) return remove();
    if (!this.contexts.get(id)?.contentTabs) await this.tabs(id);

    // Workflow preparation just refreshed these jobs. Check their known rows
    // after the formatting delay before building a tab-wide deletion index.
    for (const title of new Set(targets.map(app => app.sheetTab))) {
      const jobs = targets.filter(app => app.sheetTab === title).sort((a, b) => a.sheetRow - b.sheetRow);
      const spans: { start: number; end: number }[] = [];
      for (const { sheetRow } of jobs) {
        const last = spans.at(-1);
        if (last && sheetRow - last.end <= 32 && sheetRow - last.start < 128)
          last.end = sheetRow;
        else spans.push({ start: sheetRow, end: sheetRow });
      }
      const links = new Map<number, Map<number, string>>();
      const identities = new Map<number, string[]>();
      const red = new Set<number>();
      for (let i = 0; i < spans.length; i += 16) {
        const batch = spans.slice(i, i + 16);
        const marked = await this.redBlock(id, title, batch[0].start, batch.at(-1)!.end, links, batch, identities);
        for (const row of marked) red.add(row);
      }
      if (jobs.some(app => {
        const values = identities.get(app.sheetRow) || [];
        return red.has(app.sheetRow) ||
          linkDate(values[0] || "") !== app.date ||
          (values[1]?.trim() || "Untitled job") !== app.title.trim() ||
          (values[2]?.trim() || "To review") !== app.company.trim() ||
          normalizedJobUrl(links.get(app.sheetRow)?.get(4) || values[3] || "") !== normalizedJobUrl(app.url);
      })) return remove();
    }
    this.trace(id, `workflow red cleanup: checked ${targets.length} scoped rows; no red markers or row changes; skipped tab-wide scan`);
    return 0;
  }

  async remove(
    id: string,
    ids: string[],
    redOnly = false,
    progress?: (stage: string) => void,
    formattingAttempt = 0,
  ): Promise<number> {
    const chosen = new Set(ids),
      apps = this.applications(id, true),
      targets = apps.filter((a) => chosen.has(a.id));
    if (!targets.length) return 0;
    const context = await this.tabs(id);
    context.revision = await this.version(id);
    const deleted = new Set<string>(),
      requests: any[] = [],
      positions = new Map<string, Map<string, number>>(),
      removedRows = new Map<string, number[]>(),
      checked = new Set<string>(),
      originalCounts = new Map<string, Map<string, number>>(),
      identitySnapshots = new Map<string, string[][]>(),
      redSnapshots = new Map<string, Set<number>>(),
      formattingRanges = new Map<string, { start: number; end: number }[]>();
    const originalSummary = this.summary(id);
    let staged = false,
      committed = false;
    const identityKey = (date: string, title: string, url: string) =>
      date + "|" + title.trim() + "|" + normalizedJobUrl(url);
    this.loading.set(id, {
      tab: redOnly ? "Checking selected red links" : "Removing selected links",
      rows: 0,
      total: targets.length,
    });
    try {
      for (const title of [...new Set(targets.map((a) => a.sheetTab))]) {
        const key = (date: string, title: string, url: string) =>
          date + "|" + title.trim() + "|" + normalizedJobUrl(url);
        const counts = new Map<string, number>();
        originalCounts.set(title, counts);
        const identities = new Map<string, CareerApplication[]>();
        for (const a of apps
          .filter((a) => a.sheetTab === title)
          .sort((a, b) => a.sheetRow - b.sheetRow)) {
          const k = key(a.date, a.title, a.url),
            list = identities.get(k) || [];
          list.push(a);
          identities.set(k, list);
        }
        const expectedTargets = new Map<string, Set<string>>();
        const targetKey = (date: string, title: string, company: string) =>
          JSON.stringify([date, title.trim(), company.trim()]);
        for (const app of targets.filter((app) => app.sheetTab === title)) {
          const key = targetKey(app.date, app.title, app.company),
            urls = expectedTargets.get(key) || new Set<string>();
          urls.add(normalizedJobUrl(app.url));
          expectedTargets.set(key, urls);
        }
        const located = new Map<string, number>(),
          sheetIndex: string[][] = [],
          count = this.property(id, title)?.gridProperties?.rowCount || 1000;
        for (let start = 1; start <= count; start += 4000) {
          const rows = await this.range(
            id,
            title,
            start,
            Math.min(count, start + 3999),
            "B",
            "E",
          );
          for (const [offset, row] of rows.entries()) {
            while (sheetIndex.length < start + offset - 1) sheetIndex.push([]);
            sheetIndex[start + offset - 1] = ["", ...row];
            if (!row[3] || (row[0] && !linkDate(row[0]))) continue;
            let url = row[3];
            const expected = expectedTargets.get(
              targetKey(
                linkDate(row[0] || "") || this.today(id),
                row[1] || "Untitled job",
                row[2] || "To review",
              ),
            );
            if (
              !/^https?:\/\//i.test(url) ||
              (expected &&
                [...expected].some(
                  (target) => target !== normalizedJobUrl(url),
                ))
            )
              url = (
                await this.resolveLinks(id, title, start + offset, [
                  "",
                  row[0],
                  row[1],
                  row[2],
                  url,
                ])
              )[4];
            const countKey = key(
              linkDate(row[0] || "") || this.today(id),
              row[1] || "Untitled job",
              url,
            );
            counts.set(countKey, (counts.get(countKey) || 0) + 1);
            const app = identities
              .get(
                key(
                  linkDate(row[0] || "") || this.today(id),
                  row[1] || "Untitled job",
                  url,
                ),
              )
              ?.shift();
            if (app) located.set(app.id, start + offset);
          }
        }
        identitySnapshots.set(title, sheetIndex);
        positions.set(title, located);
        const candidates = targets
          .filter((a) => a.sheetTab === title && located.has(a.id))
          .sort((a, b) => located.get(a.id)! - located.get(b.id)!);
        const red = new Set<number>();
        if (redOnly) {
          const spans: { start: number; end: number }[] = [];
          for (const app of candidates) {
            const row = located.get(app.id)!,
              last = spans.at(-1);
            if (last && row - last.end <= 32 && row - last.start < 128)
              last.end = row;
            else spans.push({ start: row, end: row });
          }
          formattingRanges.set(title, spans);
          for (const span of spans)
            for (const row of await this.redBlock(
              id,
              title,
              span.start,
              span.end,
            ))
              red.add(row);
        }
        redSnapshots.set(title, red);
        const indices: number[] = [];
        for (const app of candidates) {
          checked.add(app.id);
          const row = located.get(app.id)!;
          if (!redOnly || red.has(row)) {
            indices.push(row - 1);
            deleted.add(app.id);
          }
        }
        this.trace(
          id,
          `${title}: ${redOnly ? "red" : "selected"} cleanup checked ${candidates.length} scoped rows; ${red.size} current red markers; deleting ${indices.length} rows`,
        );
        removedRows.set(
          title,
          indices.sort((a, b) => a - b),
        );
        for (const range of groups(indices).reverse())
          requests.push({
            deleteDimension: {
              range: {
                sheetId: this.property(id, title).sheetId,
                dimension: "ROWS",
                startIndex: range.start,
                endIndex: range.end,
              },
            },
          });
        if (indices.length) {
          const removed = new Set(indices);
          const dates = new Set(
            targets
              .filter((app) => app.sheetTab === title && deleted.has(app.id))
              .map((app) => app.date),
          );
          requests.push(
            ...renumberRequests(
              sheetIndex.filter((_, index) => !removed.has(index)),
              dates,
              this.property(id, title).sheetId,
            ),
          );
        }
      }
      if (
        redOnly &&
        targets.some((app) => app.excluded && !checked.has(app.id))
      )
        throw new Error(
          "A selected red job could not be located in Google Sheets. Refresh this date before retrying.",
        );
      if (requests.length) {
        const latest = await this.version(id);
        if (context.revision && latest && latest !== context.revision) {
          this.trace(
            id,
            "revision changed during cleanup; rechecking compact row identities and live formatting",
          );
          for (const [title, expected] of identitySnapshots) {
            const actual: string[][] = [];
            const count =
              this.property(id, title)?.gridProperties?.rowCount || 1000;
            for (let at = 1; at <= count; at += 4000) {
              const rows = await this.range(
                id,
                title,
                at,
                Math.min(count, at + 3999),
                "B",
                "E",
              );
              for (const [offset, row] of rows.entries()) {
                while (actual.length < at + offset - 1) actual.push([]);
                actual[at + offset - 1] = ["", ...row];
              }
              if (rows.length < Math.min(4000, count - at + 1)) break;
            }
            if (JSON.stringify(actual) !== JSON.stringify(expected))
              throw new Error(
                "Job rows changed while checking selected links. Sync this date and retry.",
              );
            if (redOnly) {
              const currentRed = new Set<number>();
              for (const span of formattingRanges.get(title) || [])
                for (const row of await this.redBlock(
                  id,
                  title,
                  span.start,
                  span.end,
                ))
                  currentRed.add(row);
              const changed = targets
                .filter((app) => app.sheetTab === title)
                .some((app) => {
                  const row = positions.get(title)?.get(app.id);
                  return (
                    row !== undefined &&
                    currentRed.has(row) !== !!redSnapshots.get(title)?.has(row)
                  );
                });
              if (changed) {
                if (formattingAttempt >= 2)
                  throw new Error(
                    "Selected row formatting is still changing. Wait for Google Sheets and retry the workflow.",
                  );
                this.trace(
                  id,
                  "red formatting changed during cleanup; rebuilding the deletion plan from current formatting",
                );
                return await this.remove(
                  id,
                  ids,
                  redOnly,
                  progress,
                  formattingAttempt + 1,
                );
              }
            }
          }
          context.revision = latest;
          this.trace(
            id,
            "row identities and current formatting confirmed; proceeding despite unrelated file revision changes",
          );
        }
        if (originalSummary) {
          const retained = apps.filter((app) => !deleted.has(app.id));
          this.store(id, {
            ...originalSummary,
            applicationIds: retained.map((a) => a.id),
            currentCount: retained.filter((a) => !a.archived).length,
            archivedCount: retained.filter((a) => a.archived).length,
            redCount: retained.filter((a) => a.excluded).length,
          });
          staged = true;
        }
        progress?.("Syncing row removals to Google Sheets");
        await this.google.request(
          id,
          this.url(id) + ":batchUpdate",
          "POST",
          { requests },
          false,
        );
        progress?.("Verifying removed rows in Google Sheets");
        // Verify compact identities rather than redownloading descriptions/history.
        for (const title of removedRows.keys()) {
          const removed = new Map<string, number>();
          for (const app of targets.filter(
            (a) => a.sheetTab === title && deleted.has(a.id),
          )) {
            const key = identityKey(app.date, app.title, app.url);
            removed.set(key, (removed.get(key) || 0) + 1);
          }
          if (!removed.size) continue;
          const remaining = new Map<string, number>();
          const count =
            this.property(id, title)?.gridProperties?.rowCount || 1000;
          for (let at = 1; at <= count; at += 4000) {
            const rows = await this.range(
              id,
              title,
              at,
              Math.min(count, at + 3999),
              "B",
              "E",
            );
            for (const [offset, row] of rows.entries()) {
              if (!row[3] || (row[0] && !linkDate(row[0]))) continue;
              let url = row[3];
              if (!/^https?:\/\//i.test(url))
                url = (
                  await this.resolveLinks(id, title, at + offset, [
                    "",
                    row[0],
                    row[1],
                    row[2],
                    url,
                  ])
                )[4];
              const key = identityKey(
                linkDate(row[0] || "") || this.today(id),
                row[1] || "Untitled job",
                url,
              );
              if (removed.has(key))
                remaining.set(key, (remaining.get(key) || 0) + 1);
            }
            if (rows.length < Math.min(4000, count - at + 1)) break;
          }
          for (const [key, n] of removed)
            if (
              (remaining.get(key) || 0) >
              (originalCounts.get(title)?.get(key) || 0) - n
            )
              throw new Error(
                "Google Sheets did not confirm the row deletion. The app view was restored; generation was stopped. Refresh and retry.",
              );
        }
        this.changedLocally(id, [
          ...removedRows.keys(),
          context.names.Overview,
        ]);
      }
      {
        const changes: (() => void)[] = [];
        for (const app of apps) {
          if (deleted.has(app.id)) continue;
          const row = positions.get(app.sheetTab)?.get(app.id);
          if (row) {
            const shift = (removedRows.get(app.sheetTab) || []).filter(
              (index) => index < row - 1,
            ).length;
            if (
              app.sheetRow !== row - shift ||
              (redOnly && checked.has(app.id) && app.excluded)
            )
              changes.push(() =>
                this.repo.updateApplicationLocation({
                  ...app,
                  sheetRow: row - shift,
                  ...(redOnly && checked.has(app.id)
                    ? { excluded: false }
                    : {}),
                }),
              );
          }
        }
        await this.writeCacheChanges(changes);
        const summary = this.summary(id);
        if (summary) {
          const retained = this.applications(id, true).filter(
            (a) => !deleted.has(a.id),
          );
          this.store(id, {
            ...summary,
            applicationIds: retained.map((a) => a.id),
            currentCount: retained.filter((a) => !a.archived).length,
            archivedCount: retained.filter((a) => a.archived).length,
            redCount: retained.filter((a) => a.excluded).length,
            loadedAt: Date.now(),
          });
        }
      }
      if (deleted.size) {
        const removed = targets.filter(app => deleted.has(app.id));
        const superseded = this.supersededDocumentRows(id, removed, apps);
        this.repo.clearGenerationResults(id, [...removed, ...superseded], "documents");
      }
      committed = true;
      if (deleted.size) await this.cleanGeneratedFiles(id);
      return deleted.size;
    } catch (error) {
      if (staged && !committed && originalSummary)
        this.store(id, originalSummary);
      throw error;
    } finally {
      this.loading.delete(id);
    }
  }
}
