import { z } from "zod";
import { isHttpsJobLink, normalizedJobUrl } from "../../../shared/careerRules";
import { quotedTab } from "./sheetTabs";

export const jobLinksSourceSchema = z.object({
  sheet: z.string().trim().min(1).max(2000),
  tab: z.string().trim().min(1).max(100).optional(),
  firstRow: z.number().int().min(1).max(1000000).default(1),
  runWorkflow: z.boolean().default(true),
}).strict();

export type JobLinksSource = z.infer<typeof jobLinksSourceSchema>;
export type SourceJobRow = [title: string, company: string, url: string, description: string, recommendation: string];
export const sourceJobHeaders = ["Job Titles", "Company Name", "Job Link", "Job Description", "Resume Recommendation"];
type SourceCell = {
  formattedValue?: string;
  hyperlink?: string;
  effectiveFormat?: { backgroundColor?: Color; backgroundColorStyle?: { rgbColor?: Color }; textFormat?: TextFormat };
  textFormatRuns?: { format?: TextFormat }[];
};
type Color = { red?: number; green?: number; blue?: number };
type TextFormat = { strikethrough?: boolean; foregroundColor?: Color; foregroundColorStyle?: { rgbColor?: Color }; link?: { uri?: string } };
type Grid = { rowData?: { values?: SourceCell[] }[] };
type SourceTab = { sheetId: number; title: string; gridProperties?: { rowCount: number; columnCount: number } };
const isRed = (color?: Color) => !!color && (color.red ?? 0) > 0.59 && (color.red ?? 0) > Math.max(color.green ?? 0, color.blue ?? 0) + 0.098;
const excludedText = (format?: TextFormat) => !!format?.strikethrough || isRed(format?.foregroundColorStyle?.rgbColor ?? format?.foregroundColor);

export function jobSourceSheet(value: string) {
  if (/^[A-Za-z0-9_-]{1,200}$/.test(value)) return { id: value };
  const url = URL.parse(value);
  const id = url?.origin === "https://docs.google.com" ? /^\/spreadsheets\/d\/([A-Za-z0-9_-]{1,200})(?:\/|$)/.exec(url.pathname)?.[1] : undefined;
  if (!url || !id) throw new Error("Provide a Google Sheets URL or spreadsheet ID.");
  const gid = new URLSearchParams(url.hash.slice(1)).get("gid") ?? url.searchParams.get("gid");
  return { id, gid: gid && /^\d+$/.test(gid) ? Number(gid) : undefined };
}

export async function readSourceJobRows(source: JobLinksSource, request: (url: string) => Promise<any>) {
  const { id, gid } = jobSourceSheet(source.sheet);
  const base = "https://sheets.googleapis.com/v4/spreadsheets/" + id;
  const metadata: { sheets?: { properties: SourceTab }[] } = await request(base + "?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))");
  const tabs = (metadata.sheets ?? []).map(sheet => sheet.properties);
  const grids = tabs.filter(tab => tab.gridProperties);
  const tab = source.tab ? grids.find(item => item.title === source.tab)
    : gid !== undefined ? grids.find(item => item.sheetId === gid)
    : grids.length === 1 ? grids[0] : undefined;
  if (!tab?.gridProperties) throw new Error("Specify an existing source tab or use its Google Sheets link with gid.");
  const { columnCount, rowCount } = tab.gridProperties;
  if (columnCount < 6) throw new Error("The source tab needs columns B through F.");
  const rows = new Map<string, SourceJobRow>();
  const readRows = async (first: number, end: number): Promise<void> => {
    const params = new URLSearchParams({
      fields: "sheets.data(rowData.values(formattedValue,hyperlink,textFormatRuns.format,effectiveFormat(backgroundColor,backgroundColorStyle,textFormat)))",
      ranges: quotedTab(tab.title) + "!B" + first + ":F" + end,
    });
    let response: { sheets?: { data?: Grid[] }[] };
    try { response = await request(base + "?" + params); }
    catch (error) {
      if (first === end || !/API response exceeds/.test((error as Error).message)) throw error;
      const middle = Math.floor((first + end) / 2);
      await readRows(first, middle);
      await readRows(middle + 1, end);
      return;
    }
    for (const row of response.sheets?.[0]?.data?.[0]?.rowData ?? []) {
      const [title, company, cell, description, recommendation] = row.values ?? [];
      if (!cell) continue;
      const format = cell.effectiveFormat;
      if (isRed(format?.backgroundColorStyle?.rgbColor ?? format?.backgroundColor) || excludedText(format?.textFormat)) continue;
      const uri = cell.textFormatRuns?.find(run => run.format?.link?.uri && !excludedText(run.format))?.format?.link?.uri;
      const url = (cell.hyperlink || uri || cell.formattedValue || "").trim();
      if (!isHttpsJobLink(url) || url.length > 4000) continue;
      const key = normalizedJobUrl(url);
      if (!rows.has(key)) rows.set(key, [title?.formattedValue || "", company?.formattedValue || "", url, description?.formattedValue || "", recommendation?.formattedValue || ""]);
      if (rows.size >= 50000) throw new Error("Use a newer first row. Workfolio imports fewer than 50,000 source jobs at a time.");
    }
  };
  for (let first = source.firstRow; first <= rowCount; first += 1000) {
    await readRows(first, Math.min(first + 999, rowCount));
  }
  return [...rows.values()];
}
