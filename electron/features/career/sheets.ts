import type { CareerProfile } from "../../../shared/career";
import type { CareerRepository } from "./repository";
import type { CareerGoogle } from "./google";
import {
  headerKey,
  logHeaders,
  applicationRow,
  importLogRows,
  parseBlacklistRows,
} from "./tabular";
import { overview } from "./jobs";
export {
  logHeaders,
  applicationRow,
  parseTsv,
  serializeTsv,
  importLogRows,
  parseBlacklistRows,
} from "./tabular";

const base = "https://sheets.googleapis.com/v4/spreadsheets/";
export class CareerSheets {
  constructor(
    private repo: CareerRepository,
    private google: CareerGoogle,
  ) {}
  private sheet(p: CareerProfile) {
    if (!p.sheetId)
      throw new Error("Save a spreadsheet ID or create a workbook first.");
    return base + p.sheetId;
  }
  async create(id: string) {
    const p = this.repo.profile(id);
    if (p.sheetId)
      throw new Error(
        "This profile already has a workbook. Clear the spreadsheet ID to create another.",
      );
    let sheetId: string;
    if (p.templateSheetId) {
      const template = await this.google.request(
          id,
          base + p.templateSheetId + "?fields=sheets.properties",
        ),
        tabs = ["Overview", "Blacklist", "Logs", "Info"];
      if (
        tabs.some(
          (title) =>
            !template.sheets?.some((s: any) => s.properties.title === title),
        )
      )
        throw new Error(
          "Template workbook must contain Overview, Blacklist, Logs and Info tabs.",
        );
      const created = await this.google.request(id, base.slice(0, -1), "POST", {
        properties: { title: p.name + " · Applications" },
      });
      sheetId = created.spreadsheetId;
      this.repo.saveProfile({ ...p, sheetId });
      const requests: any[] = [];
      for (const title of tabs) {
        const source = template.sheets.find(
          (s: any) => s.properties.title === title,
        ).properties;
        const copied = await this.google.request(
          id,
          base + p.templateSheetId + "/sheets/" + source.sheetId + ":copyTo",
          "POST",
          { destinationSpreadsheetId: sheetId },
        );
        requests.push({
          updateSheetProperties: {
            properties: { sheetId: copied.sheetId, title },
            fields: "title",
          },
        });
      }
      for (const original of created.sheets || [])
        requests.push({
          deleteSheet: { sheetId: original.properties.sheetId },
        });
      await this.google.request(id, base + sheetId + ":batchUpdate", "POST", {
        requests,
      });
    } else {
      const result = await this.google.request(id, base.slice(0, -1), "POST", {
        properties: { title: p.name + " · Applications" },
        sheets: ["Overview", "Blacklist", "Logs", "Info"].map((title) => ({
          properties: { title, gridProperties: { frozenRowCount: 1 } },
        })),
      });
      sheetId = result.spreadsheetId;
    }
    this.repo.saveProfile({ ...p, sheetId });
    await this.ensureTabs(id);
    if (p.templateSheetId)
      await this.google.request(
        id,
        base + sheetId + "/values:batchClear",
        "POST",
        {
          ranges: [
            "'Overview'!A:Z",
            "'Blacklist'!A:Z",
            "'Logs'!A:Z",
            "'Info'!A:Z",
          ],
        },
      );
    await this.push(id);
    return sheetId;
  }
  private async ensureTabs(id: string) {
    const p = this.repo.profile(id),
      metadata = await this.google.request(
        id,
        this.sheet(p) + "?fields=sheets.properties",
      );
    const existing = new Set(
        (metadata.sheets || []).map((s: any) => s.properties.title),
      ),
      missing = ["Overview", "Blacklist", "Logs", "Info"].filter(
        (t) => !existing.has(t),
      );
    if (missing.length)
      await this.google.request(id, this.sheet(p) + ":batchUpdate", "POST", {
        requests: missing.map((title) => ({
          addSheet: { properties: { title } },
        })),
      });
  }
  async readRows(id: string, tab: string) {
    const p = this.repo.profile(id);
    const result = await this.google.request(
      id,
      this.sheet(p) +
        "/values/" +
        encodeURIComponent("'" + tab + "'!A1:W50000"),
    );
    return (result.values || []) as unknown[][];
  }
  async pull(id: string) {
    const p = this.repo.profile(id),
      logs = await this.readRows(id, "Logs"),
      apps = importLogRows(id, logs, this.repo.applications(id));
    const blacklist = await this.readRows(id, "Blacklist"),
      info = await this.readRows(id, "Info");
    const { blacklist: importedBlocks, allowedStacks: importedStacks } =
      parseBlacklistRows(blacklist);
    const fields: Record<string, keyof CareerProfile> = {
      name: "name",
      preferredname: "preferredName",
      email: "email",
      phone: "phone",
      currentcompany: "currentCompany",
      streetaddress: "street",
      city: "city",
      state: "state",
      postalcode: "postalCode",
      linkedinprofile: "linkedin",
      githublink: "github",
      school: "education",
      timezone: "timezone",
      techstack: "skills",
    };
    const patch: Record<string, unknown> = {};
    for (const row of info) {
      const key = fields[headerKey(String(row[0] || ""))];
      if (key && row[1])
        patch[key] =
          key === "skills"
            ? String(row[1])
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean)
            : String(row[1]);
    }
    this.repo.db.transaction(() => {
      for (const a of apps) this.repo.saveApplication(a);
      this.repo.saveProfile({
        ...p,
        ...patch,
        blacklist: importedBlocks,
        allowedStacks: importedStacks,
        lastSynced: Date.now(),
        syncError: "",
      });
    });
    return apps.length;
  }
  async push(id: string) {
    const p = this.repo.profile(id);
    await this.ensureTabs(id);
    const apps = this.repo.applications(id),
      remote = await this.readRows(id, "Logs");
    if (
      remote.length &&
      !remote[0].some((c) => headerKey(String(c)) === "jobtitle")
    )
      throw new Error(
        "Logs must have its column headers in row 1. No rows changed.",
      );
    if (
      remote.length &&
      logHeaders
        .slice(0, 15)
        .some((h, i) => headerKey(String(remote[0][i] || "")) !== headerKey(h))
    )
      throw new Error(
        "Logs columns do not match the supported template. Import/copy into a new Workfolio workbook first; no rows changed.",
      );
    const updates: { range: string; values: unknown[][] }[] = [];
    if (!remote.length)
      updates.push({ range: "'Logs'!A1:W1", values: [logHeaders] });
    else
      updates.push({ range: "'Logs'!P1:W1", values: [logHeaders.slice(15)] });
    let next = Math.max(2, remote.length + 1);
    const claimed = new Set<number>();
    const normalizeDate = (value: unknown) => {
      const s = String(value || ""),
        m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
      return m
        ? m[3] + "-" + m[1].padStart(2, "0") + "-" + m[2].padStart(2, "0")
        : s;
    };
    apps.forEach((a, index) => {
      let match = remote.findIndex(
        (r, i) =>
          i > 0 &&
          (String(r[15] || "") === a.id ||
            (!r[15] &&
              String(r[4] || "") === a.url &&
              String(r[2] || "") === a.title &&
              normalizeDate(r[1]) === a.date)),
      );
      const row = match < 0 ? next++ : match + 1;
      if (claimed.has(row))
        throw new Error(
          "Ambiguous spreadsheet job rows. Pull and resolve duplicates first.",
        );
      claimed.add(row);
      updates.push({
        range: "'Logs'!A" + row + ":W" + row,
        values: [applicationRow(a, index)],
      });
    });
    const summary = overview(p, apps),
      info = [
        ["Name", p.name],
        ["Preferred Name", p.preferredName],
        ["Email", p.email],
        ["Phone", p.phone],
        ["Current Company", p.currentCompany],
        ["Street Address", p.street],
        ["City", p.city],
        ["State", p.state],
        ["Postal Code", p.postalCode],
        ["LinkedIn Profile", p.linkedin],
        ["Github Link", p.github],
        ["School", p.education],
        ["Time Zone", p.timezone],
        ["Tech Stack", p.skills.join(", ")],
      ];
    updates.push(
      { range: "'Info'!A1:B14", values: info },
      {
        range: "'Overview'!A1:E" + (summary.length + 3),
        values: [
          ["Date", "Total jobs", "Applied", "Bid rate", "Bid cost"],
          ...summary.map((r) => [
            r.date,
            r.total,
            r.applied,
            p.bidRate,
            r.bidCost,
          ]),
          [
            "Total",
            apps.length,
            summary.reduce((n, r) => n + r.applied, 0),
            "",
            summary.reduce((n, r) => n + r.bidCost, 0),
          ],
          [
            "Hours per year",
            p.hoursPerYear,
            "Annual salary target",
            p.salaryMin,
            p.salaryMax,
          ],
        ],
      },
    );
    const count = Math.max(1, p.blacklist.length, p.allowedStacks.length);
    updates.push({
      range: "'Blacklist'!A1:E" + (count + 2),
      values: [
        ["Company", "Until (YYYY-MM-DD)", "Reason", "", "Allowed Tech Stacks"],
        ["", "", "", "", ""],
        ...Array.from({ length: count }, (_, i) => [
          p.blacklist[i]?.company || "",
          p.blacklist[i]?.until || "",
          p.blacklist[i]?.reason || "",
          "",
          p.allowedStacks[i] || "",
        ]),
      ],
    });
    // Pad app-owned summary/rule ranges so removed values do not survive a later pull.
    for (const tab of ["Overview", "Blacklist"]) {
      const old = await this.readRows(id, tab),
        update = updates.find((u) => u.range.startsWith("'" + tab + "'!"))!;
      if (old.length > update.values.length) {
        while (update.values.length < old.length)
          update.values.push(["", "", "", "", ""]);
        update.range = "'" + tab + "'!A1:E" + update.values.length;
      }
    }
    // RAW prevents company names, descriptions or clipboard cells from becoming spreadsheet formulas.
    await this.google.request(
      id,
      this.sheet(p) + "/values:batchUpdate",
      "POST",
      { valueInputOption: "RAW", data: updates },
    );
    this.repo.saveProfile({
      ...this.repo.profile(id),
      lastSynced: Date.now(),
      syncError: "",
    });
  }
}
