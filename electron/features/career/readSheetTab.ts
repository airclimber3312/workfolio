import { quotedTab, resolveWorkbookTabs } from "./sheetTabs";
export interface SheetTabResult {
  rows: string[][];
  title: string;
  names: Record<string, string>;
}
/** Independent read-only requests: no Links context, revision mutation, or cache dependency. */
export async function readSheetTab(
  sheet: string,
  tab: "Overview" | "Blacklist",
  request: (url: string) => Promise<any>,
): Promise<SheetTabResult> {
  const base = "https://sheets.googleapis.com/v4/spreadsheets/" + sheet;
  const metadata = await request(base + "?fields=sheets.properties");
  const names = resolveWorkbookTabs(metadata),
    title = names[tab];
  if (!title)
    throw new Error("The linked Google Sheet is missing its " + tab + " tab.");
  const fetchRows = async (range: string) => {
    const response = await request(
      base +
        "/values/" +
        encodeURIComponent(quotedTab(title) + "!" + range) +
        "?valueRenderOption=FORMATTED_VALUE",
    );
    return (response.values || []).map((row: unknown[]) =>
      row.map((cell) => String(cell ?? "")),
    ) as string[][];
  };
  let rows: string[][];
  try {
    rows = await fetchRows("A:F");
  } catch (error) {
    if (!/API response exceeds/.test((error as Error).message)) throw error;
    rows = [];
    const count =
      metadata.sheets.find((s: any) => s.properties.title === title)?.properties
        .gridProperties?.rowCount || 1000;
    const chunk = async (start: number, end: number): Promise<string[][]> => {
      try {
        return await fetchRows("A" + start + ":F" + end);
      } catch (error) {
        if (
          !/API response exceeds/.test((error as Error).message) ||
          start === end
        )
          throw error;
        const mid = Math.floor((start + end) / 2),
          left = await chunk(start, mid),
          right = await chunk(mid + 1, end);
        if (!right.length) return left;
        while (left.length < mid - start + 1) left.push([]);
        return [...left, ...right];
      }
    };
    const mid = Math.floor(count / 2),
      left = await chunk(1, Math.max(1, mid)),
      right = count > 1 ? await chunk(mid + 1, count) : [];
    if (right.length) {
      while (left.length < mid) left.push([]);
      rows = [...left, ...right];
    } else rows = left;
  }
  while (rows.length && !rows.at(-1)!.some(Boolean)) rows.pop();
  return { rows, title, names };
}
