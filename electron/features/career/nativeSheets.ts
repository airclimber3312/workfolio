import { readSheetTab, type SheetTabResult } from "./readSheetTab";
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
import { normalizedJobUrl } from "../../../shared/careerRules";
import {
  visibleLogHeaders,
  profileToday,
  displayDate,
} from "../../../shared/careerWorkbook";
import { CareerSheetCache } from "./sheetCache";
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
export function threeMonthCutoff(today: string) {
  const [year, month, day] = today.split("-").map(Number),
    target = new Date(Date.UTC(year, month - 4, 1)),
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
};
type Binding = { id: string; row: number; tab: string; values: string[] };
const groups = (indices: number[]) => {
  const result: { start: number; end: number }[] = [];
  for (const index of [...new Set(indices)].sort((a, b) => a - b)) {
    const last = result[result.length - 1];
    if (last && last.end === index) last.end++;
    else result.push({ start: index, end: index + 1 });
  }
  return result;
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
  private readSizes = new Map<string, number>();
  private loading = new Map<
    string,
    { tab: string; rows: number; total: number }
  >();
  constructor(
    private repo: CareerRepository,
    private google: CareerGoogle,
    private options: { now?: () => Date; chunkRows?: number } = {},
  ) {
    this.cache = new CareerSheetCache(repo);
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
  applications(id: string, omitDescription = false) {
    const summary = this.summary(id);
    if (
      !summary ||
      (summary.sourceSheetId && summary.sourceSheetId !== this.sheet(id))
    )
      return [];
    const ids = new Set(summary.applicationIds);
    return this.repo
      .applications(id, omitDescription)
      .filter((a) => ids.has(a.id))
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          Number(a.archived) - Number(b.archived) ||
          a.sheetRow - b.sheetRow,
      );
  }
  async tabs(id: string) {
    const metadata = await this.google.request(
        id,
        this.url(id) +
          "?fields=sheets.properties,properties(locale,spreadsheetTheme.themeColors)",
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
      const all: string[][] = [];
      for (let at = start; at <= end; at += learned) {
        const lastRow = Math.min(end, at + learned - 1),
          rows = await this.range(id, title, at, lastRow, first, last, render);
        for (let i = 0; i < lastRow - at + 1; i++) all.push(rows[i] || []);
      }
      return all;
    }
    try {
      const result = await this.google.request(
        id,
        this.url(id) +
          "/values/" +
          encodeURIComponent(
            quotedTab(title) + "!" + first + start + ":" + last + end,
          ) +
          "?valueRenderOption=" +
          render,
      );
      return strings(result.values || []);
    } catch (error) {
      if (
        /API response exceeds/.test((error as Error).message) &&
        end > start
      ) {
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
    if (typeof cached === "number") return cached;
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
  ): Promise<number[]> {
    try {
      const result = await this.google.request(
        id,
        this.url(id) +
          "?includeGridData=true&ranges=" +
          encodeURIComponent(quotedTab(title) + "!A" + start + ":L" + end) +
          "&fields=sheets.data(startRow,startColumn,rowData.values(hyperlink,userEnteredValue.formulaValue,textFormatRuns.format,effectiveFormat(backgroundColor,backgroundColorStyle,textFormat(strikethrough,foregroundColor,foregroundColorStyle))))",
      );
      const red: number[] = [];
      for (const sheet of result.sheets || [])
        for (const block of sheet.data || [])
          for (const [index, row] of (block.rowData || []).entries()) {
            for (const [column, cell] of (row.values || []).entries()) {
              const at = (block.startColumn ?? 0) + column;
              if (![4, 10, 11].includes(at)) continue;
              const target =
                cell.hyperlink ||
                cell.textFormatRuns?.find((run: any) => run.format?.link?.uri)
                  ?.format.link.uri ||
                /^=HYPERLINK\(\s*"([^"]+)"/i.exec(
                  cell.userEnteredValue?.formulaValue || "",
                )?.[1];
              if (target && /^https?:\/\//i.test(target))
                this.cache.patch(
                  id,
                  this.sheet(id),
                  title,
                  (block.startRow ?? start - 1) + index + 1,
                  at,
                  [[target]],
                );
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
      return red;
    } catch (error) {
      if (
        /API response exceeds/.test((error as Error).message) &&
        end > start
      ) {
        const middle = Math.floor((start + end) / 2);
        return (await this.redBlock(id, title, start, middle)).concat(
          await this.redBlock(id, title, middle + 1, end),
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
                endColumnIndex: 15,
              },
              destination: {
                sheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: 15,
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
            endColumnIndex: 15,
          },
          destination: {
            sheetId: target.sheetId,
            startRowIndex: destination,
            endRowIndex: destination + height,
            startColumnIndex: 0,
            endColumnIndex: 15,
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
    let context = await this.tabs(id);
    context.revision = await this.version(id);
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
                    endColumnIndex: 15,
                  },
                  destination: {
                    sheetId: target.sheetId,
                    startRowIndex: 0,
                    endRowIndex: 1,
                    startColumnIndex: 0,
                    endColumnIndex: 15,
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
      const cutoff = threeMonthCutoff(this.today(id));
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
      for (const [title, rows] of [
        [context.names.Links, current],
        [context.names["Links - old"], old],
      ] as [string, string[][]][])
        reds.set(title, await this.redRows(id, title, rows.length));
      // Grid hyperlinks may have display labels; retain their actual destinations.
      current = current.map(
        (row, i) =>
          this.cache.row(
            id,
            this.sheet(id),
            context.names.Links,
            i + 1,
            context.revision,
          ) || row,
      );
      old = old.map(
        (row, i) =>
          this.cache.row(
            id,
            this.sheet(id),
            context.names["Links - old"],
            i + 1,
            context.revision,
          ) || row,
      );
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
      return this.summary(id)!;
    } catch (error) {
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
  /** Read a lightweight row index; download descriptions and other cells only for the chosen day. */
  async syncDate(id: string, date: string) {
    if (!linkDate(date)) throw new Error("Choose a valid date.");
    const context = await this.tabs(id);
    context.revision = await this.version(id);
    const before = this.summary(id),
      existing = this.repo
        .applications(id)
        .sort(
          (a, b) =>
            a.sheetTab.localeCompare(b.sheetTab) || a.sheetRow - b.sheetRow,
        ),
      old = this.applications(id),
      selected: CareerApplication[] = [];
    this.loading.set(id, { tab: "Links / " + date, rows: 0, total: 0 });
    try {
      for (const [title, archived] of [
        [context.names.Links, false],
        [context.names["Links - old"], true],
      ] as [string, boolean][]) {
        if (!title) continue;
        const count =
          this.property(id, title)?.gridProperties?.rowCount || 1000;
        const matching: number[] = [];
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
        const rows: string[][] = [visibleLogHeaders.map(String)],
          rowNumbers: number[] = [],
          red = new Set<number>();
        for (const group of groups(matching.map((n) => n - 1))) {
          for (let at = group.start; at < group.end; at += 128) {
            const end = Math.min(group.end, at + 128);
            const [block, marked] = await Promise.all([
              this.range(id, title, at + 1, end),
              this.redBlock(id, title, at + 1, end),
            ]);
            for (const n of marked) red.add(n);
            for (let k = 0; k < block.length; k++) {
              let row = block[k];
              if (
                [4, 10, 11].some(
                  (c) => row[c] && !/^(https?|file):\/\//i.test(row[c]),
                )
              )
                row = await this.resolveLinks(id, title, at + k + 1, row);
              rows.push(row);
              rowNumbers.push(at + k + 1);
            }
          }
        }
        const parsed = importLogRows(
          id,
          rows,
          existing.filter((a) => !selected.some((b) => b.id === a.id)),
          { preserveRows: true, allowLarge: true, date, sheetTitle: title },
        );
        const bindings = this.bind(rows, parsed, title);
        for (const binding of bindings) {
          const app = parsed.find((a) => a.id === binding.id)!;
          const sheetRow = rowNumbers[binding.row - 2];
          if (!sheetRow) continue;
          const saved = {
            ...app,
            sheetTab: title,
            sheetRow,
            archived,
            excluded: red.has(sheetRow),
          };
          this.repo.saveApplication(saved);
          selected.push(saved);
        }
      }
      const all = [...old.filter((a) => a.date !== date), ...selected];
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
      return selected.length;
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
    const apps = this.applications(id, true).filter((a) => a.date === date);
    const requests: unknown[] = [],
      titles = [...new Set(apps.map((a) => a.sheetTab))];
    for (const title of titles) {
      const property = this.property(id, title);
      for (const group of groups(
        apps.filter((a) => a.sheetTab === title).map((a) => a.sheetRow - 1),
      )) {
        if (group.end - group.start < 2) continue;
        requests.push({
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
    const context = await this.tabs(id);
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
  private async editorContext(id: string) {
    const context = await this.tabs(id);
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
      (!date && summary.archiveCutoff !== threeMonthCutoff(this.today(id)))
    ) {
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
    for (const change of data) {
      const match = /^'((?:[^']|'')+)'!([A-Z]+)(\d+)/.exec(change.range);
      if (match)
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
    return values;
  }
  /** Refresh only the opened job so comments and salary match its current sheet row. */
  async readApplication(id: string, key: string) {
    const current = this.repo.application(id, key);
    if (!this.contexts.has(id)) await this.tabs(id);
    let row =
      (
        await this.range(
          id,
          current.sheetTab,
          current.sheetRow,
          current.sheetRow,
        )
      )[0] || [];
    if ([4, 10, 11].some((c) => row[c] && !/^(https?|file):\/\//i.test(row[c])))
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
  async updateApplications(
    id: string,
    apps: CareerApplication[],
    fields: number[] = Array.from({ length: 14 }, (_, i) => i + 1),
    expected?: CareerApplication[],
  ) {
    if (!apps.length) return;
    await this.ready(
      id,
      apps.every((a) => a.date === apps[0].date) ? apps[0].date : undefined,
    );
    const data: { range: string; values: unknown[][] }[] = [];
    for (const app of apps) {
      let located = this.repo.application(id, app.id),
        identity = expected?.find((a) => a.id === app.id) || located;
      let row =
        (
          await this.range(
            id,
            located.sheetTab,
            located.sheetRow,
            located.sheetRow,
          )
        )[0] || [];
      if (
        [4, 10, 11].some(
          (column) => row[column] && !/^(https?|file):\/\//i.test(row[column]),
        )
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
        await this.pull(id, true);
        located = this.repo.application(id, app.id);
        row =
          (
            await this.range(
              id,
              located.sheetTab,
              located.sheetRow,
              located.sheetRow,
            )
          )[0] || [];
        if (
          [4, 10, 11].some(
            (column) =>
              row[column] && !/^(https?|file):\/\//i.test(row[column]),
          )
        )
          row = await this.resolveLinks(
            id,
            located.sheetTab,
            located.sheetRow,
            row,
          );
        if (!matches())
          throw new Error(
            "This job moved or changed in Google Sheets. Read the Sheet before saving.",
          );
      }
      const values = applicationRow(app, 0, this.repo.profile(id)),
        old = expected?.find((a) => a.id === app.id),
        oldValues = old
          ? applicationRow(old, 0, this.repo.profile(id))
          : undefined;
      for (const column of fields) {
        const equivalent = column === 8 ? sameChoice : equal;
        if (oldValues && equal(values[column], oldValues[column])) continue;
        if (
          oldValues &&
          !equivalent(row[column], oldValues[column]) &&
          !equivalent(row[column], values[column])
        )
          throw new Error(
            "This job changed in Google Sheets. Refresh before saving to avoid overwriting it.",
          );
        data.push({
          range:
            quotedTab(located.sheetTab) +
            "!" +
            String.fromCharCode(65 + column) +
            located.sheetRow,
          values: [[values[column] ?? ""]],
        });
      }
    }
    await this.write(id, data);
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
        14: ["processingStatus"],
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
  async append(id: string, apps: CareerApplication[]) {
    this.duplicateImports.set(id, []);
    if (!apps.length) return 0;
    let context = await this.tabs(id);
    context.revision = await this.version(id);
    if (!context.names["Links - old"]) {
      await this.ensureArchive(id, 0);
      context = this.context(id);
    }
    const indices = new Map<string, string[][]>();
    const cutoff = threeMonthCutoff(this.today(id));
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
      const at = same.length
        ? same.at(-1)!.i + 1
        : (next?.i ?? Math.max(1, index.length));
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
      const property = this.property(id, title),
        sheetId = property.sheetId;
      const gridRows = property.gridProperties?.rowCount || 1000;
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
        let column = property.gridProperties?.columnCount || 26,
          lastColumn = "";
        while (column > 0) {
          column--;
          lastColumn = String.fromCharCode(65 + (column % 26)) + lastColumn;
          column = Math.floor(column / 26);
        }
        const checked = await this.range(
          id,
          title,
          at + 1,
          at + possible,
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
      const extraRows = blankRows < desired ? desired + 10 - blankRows : 0;
      const insertionAt = at + blankRows;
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
                  endColumnIndex: 15,
                },
                destination: {
                  sheetId,
                  startRowIndex: destination,
                  endRowIndex: destination + length,
                  startColumnIndex: 0,
                  endColumnIndex: 15,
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
                  endColumnIndex: 15,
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
                endColumnIndex: 15,
              },
              cell: {
                userEnteredFormat: { textFormat: { strikethrough: false } },
              },
              fields:
                "userEnteredFormat.backgroundColor,userEnteredFormat.backgroundColorStyle,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.foregroundColorStyle,userEnteredFormat.textFormat.strikethrough",
            },
          });
        if (offset === 0 && extraRows) {
          const spareStart = at + rows.length;
          if (jobTemplate >= 0) copyStyle(title, jobTemplate, spareStart, 10);
          formatting.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: spareStart,
                endRowIndex: spareStart + 10,
                startColumnIndex: 0,
                endColumnIndex: 15,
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
        await this.google.request(
          id,
          this.url(id) + ":batchUpdate",
          "POST",
          {
            requests: [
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
                    values: row.map((v) => ({
                      userEnteredValue:
                        typeof v === "number"
                          ? { numberValue: v }
                          : { stringValue: String(v ?? "") },
                    })),
                  })),
                  fields: "userEnteredValue",
                },
              },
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
          property.gridProperties.rowCount = gridRows + extraRows;
        }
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
  async readInfo(id: string) {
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
  async writeBlacklist(id: string, rows: string[][], expected: string[][]) {
    const { names } = await this.editorContext(id),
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
    await this.write(id, data);
    await this.refreshProfileFields(id, "Blacklist");
  }
  async writeCommon(id: string, companies: string[], temporary?: string[]) {
    const { names } = await this.editorContext(id),
      rows = await this.values(id, names.Blacklist, "A:F");
    const count = Math.max(rows.length - 2, companies.length);
    if (count)
      await this.write(id, [
        {
          range: quotedTab(names.Blacklist) + "!A3:A" + (count + 2),
          values: Array.from({ length: count }, (_, index) => [
            companies[index] || "",
          ]),
        },
      ]);
    if (temporary !== undefined) {
      const count = Math.max(rows.length - 2, temporary.length);
      if (count)
        await this.write(id, [
          {
            range: quotedTab(names.Blacklist) + "!B3:B" + (count + 2),
            values: Array.from({ length: count }, (_, i) => [
              temporary[i] || "",
            ]),
          },
        ]);
    }
    await this.refreshProfileFields(id, "Blacklist");
  }
  async remove(
    id: string,
    ids: string[],
    redOnly = false,
    progress?: (stage: string) => void,
  ) {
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
      originalCounts = new Map<string, Map<string, number>>();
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
        const located = new Map<string, number>(),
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
            if (!row[3] || (row[0] && !linkDate(row[0]))) continue;
            let url = row[3];
            if (!/^https?:\/\//i.test(url))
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
          for (const span of spans)
            for (const row of await this.redBlock(
              id,
              title,
              span.start,
              span.end,
            ))
              red.add(row);
        }
        const indices: number[] = [];
        for (const app of candidates) {
          checked.add(app.id);
          const row = located.get(app.id)!;
          if (!redOnly || red.has(row) || app.excluded) {
            indices.push(row - 1);
            deleted.add(app.id);
          }
        }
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
        if (context.revision && latest && latest !== context.revision)
          throw new Error(
            "The sheet changed while checking selected links. Sync this date and retry.",
          );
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
      committed = true;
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
