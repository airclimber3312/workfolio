import ExcelJS from "exceljs";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { CareerProfile, CareerApplication } from "../../../shared/career";
import type { CareerRepository } from "./repository";
import { overview } from "./jobs";
import {
  importLogRows,
  logHeaders,
  applicationRow,
  parseBlacklistRows,
} from "./tabular";

const tabs = ["Overview", "Blacklist", "Logs", "Info"];
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const key = (s: unknown) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
export function workbookTables(p: CareerProfile, apps: CareerApplication[]) {
  const days = overview(p, apps);
  return {
    Overview: [
      ["Date", "Total jobs", "Applied", "Bid rate", "Bid cost"],
      ...days.map((r) => [r.date, r.total, r.applied, p.bidRate, r.bidCost]),
      [
        "Total",
        apps.length,
        days.reduce((n, r) => n + r.applied, 0),
        "",
        days.reduce((n, r) => n + r.bidCost, 0),
      ],
      [
        "Hours per year",
        p.hoursPerYear,
        "Salary adjustment %",
        p.salaryAdjustmentPercent,
        "",
      ],
    ],
    Info: [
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
    ],
    Blacklist: [
      ["Company", "Until (YYYY-MM-DD)", "Reason", "", "Allowed Tech Stacks"],
      ["", "", "", "", ""],
      ...Array.from(
        { length: Math.max(1, p.blacklist.length, p.allowedStacks.length) },
        (_, i) => [
          p.blacklist[i]?.company || "",
          p.blacklist[i]?.until || "",
          p.blacklist[i]?.reason || "",
          "",
          p.allowedStacks[i] || "",
        ],
      ),
    ],
  };
}
function cellText(value: ExcelJS.CellValue): unknown {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (value && typeof value === "object") {
    if ("hyperlink" in value) return value.hyperlink;
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue);
    return "";
  }
  return value ?? "";
}
export function worksheetRows(sheet: ExcelJS.Worksheet) {
  if (sheet.rowCount > 50000 || sheet.columnCount > 200)
    throw new Error(
      "Workbook exceeds 50,000 rows or 200 columns per tab. Split it first.",
    );
  const result: unknown[][] = [];
  for (let i = 1; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    result.push(
      Array.from({ length: 23 }, (_, j) => cellText(row.getCell(j + 1).value)),
    );
  }
  return result;
}
async function readWorkbook(file: string) {
  if (path.extname(file).toLowerCase() !== ".xlsx")
    throw new Error(
      "Select an .xlsx file. A .gsheet file is a browser shortcut, not workbook data.",
    );
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 25_000_000)
    throw new Error("Choose a regular XLSX workbook smaller than 25 MB.");
  const bytes = await fs.readFile(file),
    book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as any);
  for (const sheet of book.worksheets) worksheetRows(sheet);
  return { book, hash: digest(bytes) };
}
function ensureTabs(book: ExcelJS.Workbook) {
  for (const name of tabs)
    if (!book.getWorksheet(name)) {
      const sheet = book.addWorksheet(name);
      sheet.views = [{ state: "frozen", ySplit: 1 }];
    }
}
export function importWorkbookTables(
  repo: CareerRepository,
  p: CareerProfile,
  logs: unknown[][],
  blacklist: unknown[][],
  info: unknown[][],
) {
  const apps = logs.some((r) => r.some((c) => key(c) === "jobtitle"))
    ? importLogRows(p.id, logs, repo.applications(p.id))
    : [];
  const { blacklist: blocks, allowedStacks: stacks } =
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
    },
    patch: Record<string, unknown> = {};
  for (const row of info) {
    const field = fields[key(row[0])];
    if (field && row[1])
      patch[field] =
        field === "skills"
          ? String(row[1])
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : String(row[1]);
  }
  repo.db.transaction(() => {
    for (const a of apps) repo.saveApplication(a);
    repo.saveProfile({
      ...p,
      ...patch,
      blacklist: blocks,
      allowedStacks: stacks,
      lastSynced: Date.now(),
      syncError: "",
    });
  });
  return apps.length;
}
export class CareerWorkbook {
  constructor(private repo: CareerRepository) {}
  private profile(id: string) {
    const p = this.repo.profile(id);
    if (!p.workbookPath || !p.workbookApproved)
      throw new Error(
        "Choose/reselect an XLSX workbook in Connections before syncing.",
      );
    return p;
  }
  async pull(id: string) {
    const p = this.profile(id),
      { book } = await readWorkbook(p.workbookPath);
    for (const title of tabs)
      if (!book.getWorksheet(title))
        throw new Error(
          "Workbook is missing " +
            title +
            ". Choose a four-tab workbook or create one.",
        );
    return importWorkbookTables(
      this.repo,
      p,
      worksheetRows(book.getWorksheet("Logs")!),
      worksheetRows(book.getWorksheet("Blacklist")!),
      worksheetRows(book.getWorksheet("Info")!),
    );
  }
  async create(id: string, target: string) {
    const p = this.repo.profile(id);
    let book = new ExcelJS.Workbook();
    if (p.templateWorkbookPath)
      book = (await readWorkbook(p.templateWorkbookPath)).book;
    ensureTabs(book);
    for (const sheet of book.worksheets) {
      if (!tabs.includes(sheet.name)) continue;
      sheet.eachRow((row) =>
        row.eachCell((cell) => {
          if (!cell.isMerged || cell.master === cell) cell.value = null;
        }),
      );
    }
    await this.write(id, book, target, undefined);
    this.repo.saveProfile({
      ...p,
      workbookPath: target,
      workbookApproved: true,
      lastSynced: Date.now(),
      syncError: "",
    });
  }
  async push(id: string) {
    const p = this.profile(id),
      { book, hash } = await readWorkbook(p.workbookPath);
    ensureTabs(book);
    await this.write(id, book, p.workbookPath, hash);
    this.repo.saveProfile({
      ...this.repo.profile(id),
      lastSynced: Date.now(),
      syncError: "",
    });
  }
  private async write(
    id: string,
    book: ExcelJS.Workbook,
    target: string,
    originalHash: string | undefined,
  ) {
    const p = this.repo.profile(id),
      apps = this.repo.applications(id),
      sheet = book.getWorksheet("Logs")!,
      remote = worksheetRows(sheet);
    if (
      remote.some((r) => r.some(Boolean)) &&
      logHeaders.slice(0, 15).some((h, i) => key(remote[0]?.[i]) !== key(h))
    )
      throw new Error(
        "Logs row 1 must match the supported fifteen-column template. No file changed.",
      );
    sheet.getRow(1).values = logHeaders;
    const normalizedDate = (v: unknown) => {
      const s = String(v || ""),
        m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
      return m
        ? m[3] + "-" + m[1].padStart(2, "0") + "-" + m[2].padStart(2, "0")
        : s;
    };
    let next = 2;
    while (next <= remote.length && remote[next - 1].some(Boolean)) next++;
    const claimed = new Set<number>();
    apps.forEach((a, i) => {
      const existing = remote.findIndex(
        (r, j) =>
          j > 0 &&
          (r[15] === a.id ||
            (!r[15] &&
              r[4] === a.url &&
              r[2] === a.title &&
              normalizedDate(r[1]) === a.date)),
      );
      let row = existing < 0 ? next : existing + 1;
      if (existing < 0) {
        while (
          remote[next - 1]?.some(Boolean) ||
          claimed.has(next) ||
          Array.from(
            { length: 23 },
            (_, i) => sheet.getRow(next).getCell(i + 1).isMerged,
          ).some(Boolean)
        )
          next++;
        row = next++;
      }
      if (claimed.has(row))
        throw new Error(
          "Duplicate workbook job identity. Resolve duplicates before pushing.",
        );
      if (row > 50000)
        throw new Error(
          "Logs exceeds 50,000 rows. Split the workbook before pushing.",
        );
      claimed.add(row);
      const values = applicationRow(a, i);
      values.forEach((value, col) => {
        sheet.getRow(row).getCell(col + 1).value = value;
      });
    });
    for (const [name, rows] of Object.entries(workbookTables(p, apps))) {
      const tab = book.getWorksheet(name)!;
      const columns = name === "Info" ? 2 : 5;
      for (let r = 1; r <= Math.max(rows.length, tab.rowCount); r++)
        for (let c = 1; c <= columns; c++)
          tab.getRow(r).getCell(c).value = rows[r - 1]?.[c - 1] ?? null;
    }
    for (const name of tabs) {
      const tab = book.getWorksheet(name)!;
      tab.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      tab.getRow(1).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF315A64" },
      };
      tab.getRow(1).height = 24;
      if (!tab.getColumn(1).width) tab.getColumn(1).width = 16;
      for (let col = 2; col <= Math.min(tab.columnCount, 23); col++)
        if (!tab.getColumn(col).width)
          tab.getColumn(col).width = col === 6 ? 60 : 25;
    }
    const bytes = Buffer.from(await book.xlsx.writeBuffer()),
      temp = target + "." + randomUUID() + ".tmp";
    try {
      await fs.writeFile(temp, bytes, { flag: "wx" });
      if (originalHash !== undefined) {
        if (digest(await fs.readFile(target)) !== originalHash)
          throw new Error(
            "The workbook changed in another app or Drive while syncing. Pull/review it before pushing again.",
          );
        const backups = path.join(this.repo.db.root, "workbook-backups");
        await fs.mkdir(backups, { recursive: true });
        await fs.copyFile(target, path.join(backups, id + ".xlsx"));
        await fs.rename(temp, target);
      } else {
        await fs.copyFile(temp, target, fs.constants.COPYFILE_EXCL);
        await fs.unlink(temp);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error(
          "That file already exists. Choose workbook to link it, or create a workbook with a new filename.",
        );
      if (
        ["EBUSY", "EPERM", "EACCES"].includes(
          (error as NodeJS.ErrnoException).code || "",
        )
      )
        throw new Error(
          "The workbook is locked or unavailable. Close it in Excel, wait for Drive sync, and retry.",
        );
      throw error;
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
}
