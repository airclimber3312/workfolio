import ExcelJS from "exceljs";
import {mergeInfoSheet} from './infoSync';
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { CareerProfile, CareerApplication } from "../../../shared/career";
import type { CareerRepository } from "./repository";
import { applyWorkbookLayout, infoRows } from "./workbookLayout";
import { paymentPeriod } from "../../../shared/careerWorkbook";
import { isRedColor } from "./clipboard";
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
  const period = paymentPeriod(p, apps),
    specific = p.blacklist.filter((b) => b.scope !== "temporary" && !b.until),
    temporary = p.blacklist.filter((b) => b.scope === "temporary" || b.until);
  return {
    Overview: [
      ["Date", p.preferredName || p.name, ""],
      ...period.days.map((d) => [d.date, d.applied, d.adjustment || ""]),
      ["Total", period.count, ""],
      [],
      ["", period.fee, ""],
    ],
    Info: [["", ""], ...infoRows(p)],
    Blacklist: [
      ["Company", "", "", "", ""],
      [
        "Global blacklist",
        "Profile blacklist",
        "Temporary blacklist",
        "",
        "Allowed Tech Stacks",
      ],
      ...Array.from(
        {
          length: Math.max(
            1,
            p.globalBlacklist.length,
            specific.length,
            temporary.length,
            p.allowedStacks.length,
          ),
        },
        (_, i) => [
          p.globalBlacklist[i] || "",
          specific[i]?.company || "",
          temporary[i]?.company || "",
          "",
          p.allowedStacks[i] || "",
        ],
      ),
    ],
  };
}
export function excludedRows(sheet: ExcelJS.Worksheet) {
  const excluded = new Set<string>();
  sheet.eachRow((row) => {
    const cell = row.getCell(5),
      font = cell.font,
      fill = cell.fill as ExcelJS.FillPattern | undefined;
    const struck =
      font?.strike ||
      (font?.color?.argb && isRedColor(String(font.color.argb))) ||
      (fill?.fgColor?.argb && isRedColor(String(fill.fgColor.argb)));
    if (struck) {
      const value = String(cellText(cell.value));
      if (/^https:\/\//.test(value)) excluded.add(value);
    }
  });
  return excluded;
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
  excluded: Set<string> = new Set(),
) {
  excluded=new Set([...excluded,...repo.deletedApplicationUrls(p.id)]);
  const apps = logs.some((r) => r.some((c) => key(c) === "jobtitle"))
    ? importLogRows(p.id, logs, repo.applications(p.id), { excluded })
    : [];
  const {
    blacklist: blocks,
    allowedStacks: stacks,
    globalBlacklist,
  } = parseBlacklistRows(blacklist);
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
      degree: "degree",
      discipline: "discipline",
      educationdate: "educationDates",
      noticeperiod: "noticePeriod",
      ssnlast4: "ssnLast4",
      ssn: "ssnLast4",
      bidprompt:'tailoringPrompt',
      ethnicity: "ethnicity",
      citystate: "city",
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
  if(typeof patch.city==='string'&&patch.city.includes(',')){
    const parts=patch.city.split(',');patch.city=parts[0].trim();patch.state=parts.slice(1).join(',').trim();
  }
  for(const row of info){
    if(key(row[0])==='salaryrange'){
      const values=String(row[1]||'').match(/\d[\d,]*(?:\.\d+)?\s*k?/gi)||[];
      const amount=(value:string)=>Number(value.replace(/[,k\s]/gi,''))*(/k/i.test(value)?1000:1);
      if(values.length>=2){patch.salaryMin=amount(values[0]!);patch.salaryMax=amount(values[1]!);}
    }
  }
  repo.db.transaction(() => {
    for (const existing of repo.applications(p.id))
      if (excluded.has(existing.url))
        repo.saveApplication({
          ...existing,
          excluded: true,
          validity: "Invalid",
          validityReason: "Excluded red/struck-through application link.",
        });
    for (const a of apps) repo.saveApplication(a);
    if (globalBlacklist) repo.setGlobalBlacklist(globalBlacklist);
    const privateRows=Object.fromEntries(info.map(row=>[key(row[0]),String(row[1]??'')]));
    const privatePatch={...(privateRows.dob?{dob:privateRows.dob}:{}),...(privateRows.password?{applicationPassword:privateRows.password}:{}),...(patch.ssnLast4?{ssn:String(patch.ssnLast4)}:{})};
    const privateData=Object.keys(privatePatch).length?{...repo.privateProfile(p.id),...privatePatch}:undefined;
    repo.saveProfile({
      ...p,
      ...patch,
      blacklist: blocks,
      allowedStacks: stacks,
      lastSynced: Date.now(),
      syncError: "",
    },privateData);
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
      excludedRows(book.getWorksheet("Logs")!),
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
    const excluded = new Set([...excludedRows(sheet),...this.repo.deletedApplicationUrls(id)]),
      merged = new Map<string, CareerApplication>();
    if (remote.some((r) => r.some(Boolean)))
      for (const a of importLogRows(id, remote, apps, { excluded }))
        merged.set(a.id, a);
    for (const a of apps)
      if (!a.excluded && !excluded.has(a.url)) merged.set(a.id, a);
    let dob = "",applicationPassword='';
    try {
      const privateData=this.repo.privateProfile(id);dob=privateData.dob;applicationPassword=privateData.applicationPassword;
    } catch {}
    const originalInfo=worksheetRows(book.getWorksheet('Info')!);
    applyWorkbookLayout(book, p, [...merged.values()], dob);
    if(applicationPassword)book.getWorksheet('Info')!.addRow(['Password:',applicationPassword]);
    mergeInfoSheet(book.getWorksheet('Info')!,originalInfo);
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
