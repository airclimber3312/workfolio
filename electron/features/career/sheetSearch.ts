import { searchTerms } from "../../../shared/search";
import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { quotedTab } from "./sheetTabs";
import type { CareerGoogle } from "./google";

export type SearchSource = { title: string; rowCount: number };

/** The query lives in a literal string cell; it is never interpolated into a formula. */
export function jobSearchFormula(
  sources: SearchSource[],
  offset: number,
  limit: number,
  termCount = 1,
) {
  const arrays = sources.map(({ title, rowCount }, index) => {
    const range = (column: string) =>
      `${quotedTab(title)}!${column}2:${column}${Math.max(2, rowCount)}`;
    const text = ["C", "D", "G", "E"]
      .map((c) => `IFERROR(${range(c)},"")`)
      .join('&" "&');
    const conditions = Array.from(
      { length: termCount },
      (_, i) => `ISNUMBER(FIND(LOWER($D$${i + 1}),LOWER(${text})))`,
    ).join(",");
    return `IFERROR(FILTER(HSTACK(ROW(${range("E")})*0+${index + 1},ROW(${range("E")})),${range("E")}<>"",${conditions}),HSTACK(0,0))`;
  });
  return `=ARRAYFORMULA(IFERROR(QUERY(VSTACK(${arrays.join(",")}),"select Col1, Col2 where Col2 > 0 order by Col1, Col2 desc limit ${limit + 1} offset ${offset}",0),HSTACK(0,0)))`;
}

/** Search on Google's calculation engine; download only a page of matching source row numbers. */
export async function searchSheetPositions(options: {
  profileId: string;
  sheetId: string;
  metadata: any;
  sources: SearchSource[];
  query: string;
  offset: number;
  limit: number;
  google: CareerGoogle;
  trace: (message: string) => void;
}) {
  const {
    profileId,
    sheetId,
    metadata,
    sources,
    query,
    offset,
    limit,
    google,
    trace,
  } = options;
  const base = "https://sheets.googleapis.com/v4/spreadsheets/" + sheetId;
  const title =
    "_Workfolio_Search_" + randomUUID().replace(/-/g, "").slice(0, 16);
  const existing = new Set(
    (metadata.sheets || []).map((s: any) => s.properties.sheetId),
  );
  let sheet = randomInt(1, 2_000_000_000);
  while (existing.has(sheet)) sheet = randomInt(1, 2_000_000_000);
  const terms = searchTerms(query);
  let created = false;
  try {
    trace(
      `creating temporary hidden search tab; ${sources.length} source tabs; offset=${offset}, limit=${limit}`,
    );
    await google.request(
      profileId,
      base + ":batchUpdate",
      "POST",
      {
        requests: [
          {
            addSheet: {
              properties: {
                sheetId: sheet,
                title,
                hidden: true,
                gridProperties: {
                  rowCount: Math.max(limit + 3, terms.length),
                  columnCount: 4,
                },
              },
            },
          },
          {
            updateCells: {
              start: { sheetId: sheet, rowIndex: 0, columnIndex: 0 },
              rows: Array.from(
                { length: Math.max(2, terms.length) },
                (_, row) => ({
                  values: [
                    row === 0
                      ? {
                          userEnteredValue: { stringValue: "Workfolio search" },
                        }
                      : row === 1
                        ? {
                            userEnteredValue: {
                              formulaValue: jobSearchFormula(
                                sources,
                                offset,
                                limit,
                                terms.length,
                              ),
                            },
                          }
                        : {},
                    {},
                    {},
                    terms[row] === undefined
                      ? {}
                      : { userEnteredValue: { stringValue: terms[row] } },
                  ],
                }),
              ),
              fields: "userEnteredValue",
            },
          },
        ],
      },
      false,
    );
    created = true;
    const deadline = Date.now() + 15000;
    while (true) {
      const result = await google.request(
        profileId,
        base +
          "/values/" +
          encodeURIComponent(quotedTab(title) + "!A2:B" + (limit + 2)) +
          "?valueRenderOption=UNFORMATTED_VALUE",
      );
      const rows = result.values || [];
      if (rows[0]?.[0] !== undefined && rows[0]?.[0] !== "") {
        if (typeof rows[0][0] === "string" && rows[0][0].startsWith("#"))
          throw new Error(
            "Google Sheets could not calculate the search results (" +
              rows[0][0] +
              ").",
          );
        const positions: { title: string; row: number }[] = [];
        for (const row of rows) {
          const source = Number(row[0]),
            at = Number(row[1]);
          if (source === 0 && at === 0) continue;
          if (
            !Number.isInteger(source) ||
            !sources[source - 1] ||
            !Number.isInteger(at) ||
            at < 2 ||
            at > Math.max(2, sources[source - 1].rowCount)
          )
            throw new Error(
              "Google Sheets returned an invalid search row. Retry the search.",
            );
          positions.push({ title: sources[source - 1].title, row: at });
        }
        trace(
          `search calculated: ${Math.min(positions.length, limit)} matches in this page; more=${positions.length > limit}`,
        );
        return {
          positions: positions.slice(0, limit),
          hasMore: positions.length > limit,
          nextOffset: offset + limit,
        };
      }
      if (Date.now() >= deadline)
        throw new Error(
          "Google Sheets search calculation timed out. Retry the search.",
        );
      trace("waiting for Sheets search calculation (250 ms)");
      await delay(250);
    }
  } finally {
    if (created) {
      try {
        await google.request(
          profileId,
          base + ":batchUpdate",
          "POST",
          { requests: [{ deleteSheet: { sheetId: sheet } }] },
          false,
        );
        trace("temporary search tab removed");
      } catch {
        trace(
          "temporary search tab cleanup failed; source job tabs were not modified",
        );
      }
    }
  }
}
