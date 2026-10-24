import ExcelJS from "exceljs";
import {mergeInfoSheet} from './infoSync';
import {resolveWorkbookTabs,quotedTab} from './sheetTabs';
import { applyWorkbookLayout } from "./workbookLayout";
import { googleLayoutRequests } from "./googleLayout";
import { importWorkbookTables } from "./workbook";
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
  private names=new Map<string,Record<string,string>>();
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
      const templateNames=resolveWorkbookTabs(template);
      if (
        tabs.some(
          (title) =>
            !templateNames[title],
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
          (s: any) => s.properties.title === templateNames[title],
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
    const names=resolveWorkbookTabs(metadata);
    this.names.set(p.sheetId,names);
    const existing = new Set(Object.keys(names)),
      missing = ["Overview", "Blacklist", "Logs", "Info"].filter(
        (t) => !existing.has(t),
      );
    if (missing.length){
      await this.google.request(id, this.sheet(p) + ":batchUpdate", "POST", {
        requests: missing.map((title) => ({
          addSheet: { properties: { title } },
        })),
      });
      for(const name of missing)names[name]=name;
    }
  }
  async readRows(id: string, tab: string) {
    const p = this.repo.profile(id);
    if(!this.names.has(p.sheetId))await this.ensureTabs(id);
    const title=this.names.get(p.sheetId)?.[tab]||tab;
    const result = await this.google.request(
      id,
      this.sheet(p) +
        "/values/" +
        encodeURIComponent(quotedTab(title)+"!A1:Y50000"),
    );
    return (result.values || []) as unknown[][];
  }
  private async excludedLinks(id: string) {
    const profile=this.repo.profile(id);
    if(!this.names.has(profile.sheetId))await this.ensureTabs(id);
    const range=quotedTab(this.names.get(profile.sheetId)?.Logs||'Logs')+'!E1:E50000';
    const p = this.repo.profile(id),
      data = await this.google.request(
        id,
        this.sheet(p) +
          "?includeGridData=true&ranges="+encodeURIComponent(range)+"&fields=sheets.data.rowData.values(hyperlink,formattedValue,effectiveFormat)",
      );
    const excluded = new Set<string>();
    for (const sheet of data.sheets || [])
      for (const block of sheet.data || [])
        for (const row of block.rowData || [])
          for (const cell of row.values || []) {
            const f = cell.effectiveFormat,
              colors = [f?.backgroundColor, f?.textFormat?.foregroundColor],
              red = colors.some(
                (c) =>
                  c &&
                  (c.red || 0) > 0.6 &&
                  (c.red || 0) > (c.green || 0) + 0.1 &&
                  (c.red || 0) > (c.blue || 0) + 0.1,
              );
            if (f?.textFormat?.strikethrough || red) {
              const value = cell.hyperlink || cell.formattedValue;
              if (value) excluded.add(value);
            }
          }
    return excluded;
  }
  async pull(id: string) {
    await this.ensureTabs(id);
    const p = this.repo.profile(id);
    const blacklist=await this.readRows(id,'Blacklist');
    if(blacklist[1]&&blacklist[1][4])blacklist[1][0]='Global blacklist';
    return importWorkbookTables(
      this.repo,
      p,
      await this.readRows(id, "Logs"),
      blacklist,
      await this.readRows(id, "Info"),
      await this.excludedLinks(id),
    );
  }
  async push(id: string) {
    await this.ensureTabs(id);
    const p = this.repo.profile(id),
      local = this.repo.applications(id),
      remote = await this.readRows(id, "Logs"),
      excluded = new Set([...await this.excludedLinks(id),...this.repo.deletedApplicationUrls(id)]),
      combined = new Map<string, (typeof local)[number]>();
    if (remote.some((r) => r.some(Boolean)))
      for (const a of importLogRows(id, remote, local, { excluded }))
        combined.set(a.id, a);
    for (const a of local)
      if (!a.excluded && !excluded.has(a.url)) combined.set(a.id, a);
    const book = new ExcelJS.Workbook();
    for (const name of ["Overview", "Blacklist", "Logs", "Info"])
      book.addWorksheet(name);
    let dob = "",applicationPassword='';
    try {
      const privateData=this.repo.privateProfile(id);dob=privateData.dob;applicationPassword=privateData.applicationPassword;
    } catch {}
    applyWorkbookLayout(book, p, [...combined.values()], dob);
    if(applicationPassword)book.getWorksheet('Info')!.addRow(['Password:',applicationPassword]);
    mergeInfoSheet(book.getWorksheet('Info')!,await this.readRows(id,'Info'));
    const metadata = await this.google.request(
      id,
      this.sheet(p) +
        "?fields=sheets(properties,conditionalFormats),namedRanges",
    );
    const names=this.names.get(p.sheetId)||{};
    const canonical={...metadata,sheets:(metadata.sheets||[]).map((sheet:any)=>({...sheet,properties:{...sheet.properties,title:Object.keys(names).find(key=>names[key]===sheet.properties.title)||sheet.properties.title}}))};
    await this.google.request(id, this.sheet(p) + ":batchUpdate", "POST", {
      requests: googleLayoutRequests(book, canonical,names),
    });
    this.repo.saveProfile({
      ...this.repo.profile(id),
      lastSynced: Date.now(),
      syncError: "",
    });
  }
}
