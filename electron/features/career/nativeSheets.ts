import type {
  CareerApplication,
  CareerProfile,
  NativeSheetSummary,
} from "../../../shared/career";
import type { CareerRepository } from "./repository";
import type { CareerGoogle } from "./google";
import { resolveWorkbookTabs, quotedTab, workbookTabs } from "./sheetTabs";
import { importSheetTables } from "./sheetData";
import { applicationRow, headerKey } from "./tabular";
import { normalizedJobUrl } from "../../../shared/careerRules";
const base = "https://sheets.googleapis.com/v4/spreadsheets/";
const stringRows = (rows: unknown[][]) =>
  rows.map((row) => row.map((value) => String(value ?? "")));
const equal = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");
type StoredSummary = NativeSheetSummary & {
  rowValues?: Record<string, string[]>;
};
type Binding = { row: number; values: string[]; id: string };

/** Native Sheets is authoritative. No local workbook, exports, or layout recreation. */
export class NativeCareerSheets {
  constructor(
    private repo: CareerRepository,
    private google: CareerGoogle,
  ) {}
  private url(id: string) {
    const p = this.repo.profile(id);
    if (!p.sheetId)
      throw new Error("Link this profile to a Google Sheet first.");
    return base + p.sheetId;
  }
  summary(id: string): StoredSummary | undefined {
    const row = this.repo.db.connection
      .prepare("SELECT data FROM career_settings WHERE key=?")
      .get("native-sheet:" + id);
    return row ? JSON.parse(String(row.data)) : undefined;
  }
  private store(id: string, summary: StoredSummary) {
    this.repo.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run("native-sheet:" + id, JSON.stringify(summary));
  }
  applications(id: string) {
    const ids = new Set(this.summary(id)?.applicationIds || []);
    return this.repo.applications(id).filter((a) => ids.has(a.id));
  }
  async tabs(id: string) {
    const metadata = await this.google.request(
      id,
      this.url(id) + "?fields=sheets.properties,properties.locale",
    );
    const names = resolveWorkbookTabs(metadata);
    const missing = workbookTabs.filter((tab) => !names[tab]);
    if (missing.length)
      throw new Error(
        "The linked Google Sheet is missing " +
          missing.join(", ") +
          ". Expected Overview, Blacklist, Logs and Info; profile-prefixed names are supported. No tabs were created.",
      );
    return { metadata, names };
  }
  private async values(id: string, title: string, columns = "A:O") {
    const result = await this.google.request(
      id,
      this.url(id) +
        "/values/" +
        encodeURIComponent(quotedTab(title) + "!" + columns) +
        "?valueRenderOption=FORMATTED_VALUE",
    );
    return stringRows(result.values || []);
  }
  private header(rows: string[][]) {
    const index = rows.findIndex((row) =>
      row.some((cell) => headerKey(cell) === "jobtitle"),
    );
    if (index < 0)
      throw new Error("Logs must contain its header row. No data was changed.");
    const expected = ["date", "jobtitle", "companyname", "applicationlink"];
    for (const name of expected)
      if (!rows[index].some((cell) => headerKey(cell) === name))
        throw new Error("Logs is missing a required column: " + name);
    if (headerKey(rows[index][4] || "") !== "applicationlink")
      throw new Error(
        "Logs must use the supplied A:O column layout, with Application Link in E.",
      );
    return index;
  }
  private async redRows(id: string, title: string, count: number) {
    if (!count) return new Set<number>();
    const result = await this.google.request(
      id,
      this.url(id) +
        "?includeGridData=true&ranges=" +
        encodeURIComponent(quotedTab(title) + "!E1:E" + count) +
        "&fields=sheets.data(startRow,rowData.values.effectiveFormat)",
    );
    const red = new Set<number>();
    for (const sheet of result.sheets || [])
      for (const block of sheet.data || [])
        for (const [index, row] of (block.rowData || []).entries()) {
          const f = row.values?.[0]?.effectiveFormat;
          const colors = [
            f?.backgroundColor,
            f?.backgroundColorStyle?.rgbColor,
            f?.textFormat?.foregroundColor,
            f?.textFormat?.foregroundColorStyle?.rgbColor,
          ];
          if (
            f?.textFormat?.strikethrough ||
            colors.some(
              (c) =>
                c &&
                (c.red || 0) > 0.6 &&
                (c.red || 0) > (c.green || 0) + 0.1 &&
                (c.red || 0) > (c.blue || 0) + 0.1,
            )
          )
            red.add((block.startRow || 0) + index + 1);
        }
    return red;
  }
  async pull(id: string) {
    const { names } = await this.tabs(id);
    const [logs, blacklist, info, overview] = await Promise.all([
      this.values(id, names.Logs),
      this.values(id, names.Blacklist, "A:F"),
      this.values(id, names.Info, "A:B"),
      this.values(id, names.Overview, "A:F"),
    ]);
    this.header(logs);
    const red = await this.redRows(id, names.Logs, logs.length);
    const common = blacklist
      .slice(2)
      .map((row) => (row[0] || "").trim())
      .filter(Boolean);
    const nativeBlacklist = blacklist.map((row) => [...row]);
    if (nativeBlacklist[1]) nativeBlacklist[1][0] = "Global blacklist";
    const apps = importSheetTables(
      this.repo,
      this.repo.profile(id),
      logs,
      nativeBlacklist,
      info,
    );
    const bindings = this.bind(logs, apps);
    for (const app of apps) {
      const binding = bindings.find((row) => row.id === app.id);
      this.repo.saveApplication({
        ...app,
        excluded: !!binding && red.has(binding.row),
      });
    }
    const summary: StoredSummary = {
      rowValues: Object.fromEntries(
        bindings.map((row) => [row.id, row.values]),
      ),
      titles: names,
      overview,
      applicationIds: apps.map((a) => a.id),
      redCount: red.size,
      loadedAt: Date.now(),
      commonDiffers:
        JSON.stringify(common) !== JSON.stringify(this.repo.globalBlacklist()),
    };
    this.store(id, summary);
    return summary;
  }
  private bind(rows: string[][], apps: CareerApplication[]): Binding[] {
    const header = this.header(rows),
      used = new Set<string>(),
      result: Binding[] = [];
    for (let index = header + 1; index < rows.length; index++) {
      const values = rows[index],
        url = normalizedJobUrl(values[4] || "");
      if (!url) continue;
      const rawDate = (values[1] || "").trim(),
        parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(rawDate);
      const date = parts
        ? parts[3] +
          "-" +
          parts[1].padStart(2, "0") +
          "-" +
          parts[2].padStart(2, "0")
        : rawDate;
      const candidates = apps.filter(
        (a) =>
          !used.has(a.id) &&
          normalizedJobUrl(a.url) === url &&
          (!date || a.date === date),
      );
      const app = candidates.find((a) => a.title === (values[2] || ""));
      if (app) {
        used.add(app.id);
        result.push({ row: index + 1, values, id: app.id });
      }
    }
    return result;
  }
  private async write(
    id: string,
    data: { range: string; values: unknown[][] }[],
  ) {
    for (let offset = 0; offset < data.length; offset += 200)
      await this.google.request(
        id,
        this.url(id) + "/values:batchUpdate",
        "POST",
        { valueInputOption: "RAW", data: data.slice(offset, offset + 200) },
      );
  }
  async updateApplications(
    id: string,
    apps: CareerApplication[],
    fields: number[] = Array.from({ length: 14 }, (_, i) => i + 1),
    expected?: CareerApplication[],
  ) {
    if (!apps.length) return;
    const { names } = await this.tabs(id),
      rows = await this.values(id, names.Logs),
      bindings = this.bind(rows, expected || apps),
      data: { range: string; values: unknown[][] }[] = [];
    for (const app of apps) {
      const binding = bindings.find((row) => row.id === app.id);
      if (!binding)
        throw new Error(
          "A selected job no longer exists in Logs. Refresh the Google Sheet before retrying.",
        );
      const values = applicationRow(app, 0, this.repo.profile(id));
      const old = expected?.find((row) => row.id === app.id),
        oldValues = old
          ? applicationRow(old, 0, this.repo.profile(id))
          : undefined;
      for (const column of fields) {
        if (oldValues && equal(values[column], oldValues[column])) continue;
        if (
          oldValues &&
          !equal(
            binding.values[column],
            this.summary(id)?.rowValues?.[app.id]?.[column] ??
              oldValues[column],
          ) &&
          !equal(binding.values[column], values[column])
        )
          throw new Error(
            "This job changed in Google Sheets. Refresh before saving to avoid overwriting it.",
          );
        data.push({
          range:
            quotedTab(names.Logs) +
            "!" +
            String.fromCharCode(65 + column) +
            binding.row,
          values: [[values[column] ?? ""]],
        });
      }
    }
    await this.write(id, data);
    for (const app of apps) this.repo.saveApplication(app);
  }
  async append(id: string, apps: CareerApplication[]) {
    const { names } = await this.tabs(id),
      rows = await this.values(id, names.Logs);
    this.header(rows);
    const existing = new Set(
        rows.slice(1).map((row) => normalizedJobUrl(row[4] || "")),
      ),
      added: CareerApplication[] = [];
    for (const app of apps)
      if (!existing.has(normalizedJobUrl(app.url))) {
        existing.add(normalizedJobUrl(app.url));
        added.push(app);
      }
    for (let offset = 0; offset < added.length; offset += 100) {
      const chunk = added.slice(offset, offset + 100),
        values = chunk.map((app, index) =>
          applicationRow(
            app,
            rows.length + offset + index,
            this.repo.profile(id),
          ).slice(0, 15),
        );
      await this.google.request(
        id,
        this.url(id) +
          "/values/" +
          encodeURIComponent(quotedTab(names.Logs) + "!A:O") +
          ":append?valueInputOption=RAW&insertDataOption=INSERT_ROWS",
        "POST",
        { values, majorDimension: "ROWS" },
        false,
      );
    }
    await this.pull(id);
    return added.length;
  }
  async readInfo(id: string) {
    const { names } = await this.tabs(id);
    return (await this.values(id, names.Info, "A:B")).map((row) => [
      row[0] || "",
      row[1] || "",
    ]);
  }
  async writeInfo(id: string, rows: string[][], expected: string[][]) {
    const { names } = await this.tabs(id),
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
    await this.pull(id);
  }
  async readBlacklist(id: string) {
    const { names } = await this.tabs(id);
    return this.values(id, names.Blacklist, "A:F");
  }
  async writeBlacklist(id: string, rows: string[][], expected: string[][]) {
    const { names } = await this.tabs(id),
      current = await this.values(id, names.Blacklist, "A:F");

    const data: { range: string; values: unknown[][] }[] = [];
    for (let index = 2; index < Math.max(rows.length, expected.length); index++)
      for (const column of [1, 2, 4, 5])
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
    await this.pull(id);
  }
  async writeCommon(id: string, companies: string[]) {
    const { names } = await this.tabs(id),
      rows = await this.values(id, names.Blacklist, "A:A");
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
    await this.pull(id);
  }
  async remove(id: string, ids: string[], redOnly = false) {
    const { metadata, names } = await this.tabs(id),
      rows = await this.values(id, names.Logs),
      apps = this.applications(id),
      selected = new Set(ids);
    const red = redOnly
      ? await this.redRows(id, names.Logs, rows.length)
      : undefined;
    const bindings = this.bind(rows, apps).filter(
      (row) => selected.has(row.id) && (!red || red.has(row.row)),
    );
    const sheetId = metadata.sheets.find(
      (sheet: any) => sheet.properties.title === names.Logs,
    ).properties.sheetId;
    const indices = [...new Set(bindings.map((row) => row.row - 1))].sort(
      (a, b) => b - a,
    );
    if (indices.length)
      await this.google.request(
        id,
        this.url(id) + ":batchUpdate",
        "POST",
        {
          requests: indices.map((index) => ({
            deleteDimension: {
              range: {
                sheetId,
                dimension: "ROWS",
                startIndex: index,
                endIndex: index + 1,
              },
            },
          })),
        },
        false,
      );
    // Only the cache is adjusted here; remote deletion already succeeded.
    for (const binding of bindings)
      this.repo.saveApplication({
        ...this.repo.application(id, binding.id),
        excluded: true,
      });
    await this.pull(id);
    return indices.length;
  }
}
