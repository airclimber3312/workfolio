// In-memory Google transport for native adapter tests. No credentials or live API calls.
const clone = (value) => JSON.parse(JSON.stringify(value));
function a1(range) {
  const match = /^'((?:[^']|'')+)'!([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/.exec(
    range,
  );
  if (!match) throw Error("Invalid fixture range " + range);
  return {
    title: match[1].replace(/''/g, "'"),
    first: match[2].charCodeAt(0) - 65,
    last: (match[4] || match[2]).charCodeAt(0) - 65,
    start: +(match[3] || 1) - 1,
    end: match[5] ? +match[5] : match[3] ? +match[3] : Infinity,
  };
}
class NativeSheetsFixture {
  constructor() {
    this.files = {};
    this.calls = [];
    this.failLargeAbove = Infinity;
    this.failAt = 0;
    this.valueCalls = 0;
  }
  add(id, tables, red = {}) {
    this.files[id] = {
      version: 1,
      protectedRanges: [],
      namedRanges: [],
      conditionalFormats: Object.fromEntries(Object.keys(tables).map(title => [title, []])),
      tables,
      red: Object.fromEntries(
        Object.entries(red).map(([title, rows]) => [title, new Set(rows)]),
      ),
      ids: Object.fromEntries(
        Object.keys(tables).map((title, index) => [title, index]),
      ),
      rowCounts: Object.fromEntries(
        Object.entries(tables).map(([title, rows]) => [
          title,
          Math.max(1000, rows.length),
        ]),
      ),
    };
  }
  mutate(id, fn) {
    fn(this.files[id].tables);
    this.files[id].version++;
  }
  request = async (_profile, url, method = "GET", body, retry = true) => {
    this.calls.push({
      url,
      method,
      body: body ? clone(body) : undefined,
      retry,
    });
    const parsed = new URL(url),
      pathname = decodeURIComponent(parsed.pathname);
    if (parsed.hostname === "www.googleapis.com") {
      const id = pathname.split("/").pop(),
        file = this.files[id];
      return file
        ? { version: String(file.version) }
        : {
            mimeType: "application/vnd.google-apps.folder",
            driveId: "shared",
            capabilities: { canAddChildren: true },
          };
    }
    const id = /\/spreadsheets\/([^/:]+)/.exec(pathname)?.[1],
      file = this.files[id];
    if (!file) throw Error("Fixture spreadsheet not found");
    if (parsed.searchParams.has("includeGridData")) {
      const sheets = new Map();
      for (const text of parsed.searchParams.getAll("ranges")) {
        const range = a1(text),
          rows = file.tables[range.title].slice(range.start, range.end);
        if (!sheets.has(range.title))
          sheets.set(range.title, {
            properties: { title: range.title },
            data: [],
          });
        sheets.get(range.title).data.push({
          startRow: range.start,
          startColumn: range.first,
          rowData: rows.map((_, i) => ({
            values: Array.from(
              { length: range.last - range.first + 1 },
              (_, column) => ({
                formattedValue: String(
                  file.tables[range.title][i + range.start]?.[
                    range.first + column
                  ] ?? "",
                ),
                ...(file.tables[range.title][i + range.start]?.__links?.[
                  range.first + column
                ]
                  ? {
                      hyperlink:
                        file.tables[range.title][i + range.start].__links[
                          range.first + column
                        ],
                    }
                  : {}),
                effectiveFormat:
                  range.first + column === 4 &&
                  file.red[range.title]?.has(i + range.start + 1)
                    ? { backgroundColorStyle: { rgbColor: { red: 1 } } }
                    : {},
              }),
            ),
          })),
        });
      }
      return { sheets: [...sheets.values()] };
    }
    if (pathname.endsWith("/values:batchGet")) {
      return {
        valueRanges: parsed.searchParams.getAll("ranges").map((text) => {
          const range = a1(text),
            rows = file.tables[range.title] || [];
          const values = rows
            .slice(range.start, range.end)
            .map((row) =>
              Array.from(
                { length: range.last - range.first + 1 },
                (_, i) => row[range.first + i] ?? "",
              ),
            );
          while (values.length && !values.at(-1).some((value) => value !== ""))
            values.pop();
          return { range: text, values };
        }),
      };
    }
    if (pathname.endsWith("/values:batchUpdate")) {
      for (const change of body.data) {
        const range = a1(change.range),
          rows = file.tables[range.title];
        for (let i = 0; i < change.values.length; i++) {
          rows[range.start + i] ??= [];
          for (let j = 0; j < change.values[i].length; j++) {
            while (rows[range.start + i].length <= range.first + j)
              rows[range.start + i].push("");
            rows[range.start + i][range.first + j] = change.values[i][j];
          }
        }
      }
      file.version++;
      return {};
    }
    if (pathname.endsWith(":batchUpdate")) {
      // Work on a copy: Google applies all subrequests atomically.
      const backup = clone({
          tables: file.tables,
          ids: file.ids,
          rowCounts: file.rowCounts,
          protectedRanges: file.protectedRanges,
          namedRanges: file.namedRanges,
          conditionalFormats: file.conditionalFormats,
        }),
        redBackup = Object.fromEntries(
          Object.entries(file.red).map(([t, r]) => [t, new Set(r)]),
        );
      try {
        for (const request of body.requests) {
          if (request.deleteConditionalFormatRule || request.addConditionalFormatRule) {
            const change = request.deleteConditionalFormatRule || request.addConditionalFormatRule;
            const sheetId = request.deleteConditionalFormatRule ? change.sheetId : change.rule.ranges[0].sheetId;
            const title = Object.keys(file.ids).find(t => file.ids[t] === sheetId);
            const rules = file.conditionalFormats[title] ||= [];
            if (request.deleteConditionalFormatRule) {
              if (change.index < 0 || change.index >= rules.length) throw Error("Invalid rule index");
              rules.splice(change.index, 1);
            } else rules.splice(change.index, 0, clone(change.rule));
            continue;
          }

          if (request.updateNamedRange) {
            const change = request.updateNamedRange;
            const named = file.namedRanges.find(n => n.namedRangeId === change.namedRange.namedRangeId);
            if (!named) throw Error("Named range not found");
            if (change.fields !== "range") throw Error("Unsupported named-range field mask");
            named.range = clone(change.namedRange.range);
            continue;
          }

          if (request.addProtectedRange) file.protectedRanges.push(clone(request.addProtectedRange.protectedRange));
          if (request.deleteProtectedRange) file.protectedRanges = file.protectedRanges.filter(range => range.protectedRangeId !== request.deleteProtectedRange.protectedRangeId);

          if (request.addSheet) {
            const p = request.addSheet.properties;
            file.tables[p.title] = [];
            file.ids[p.title] = p.sheetId;
            file.rowCounts[p.title] = p.gridProperties?.rowCount || 1000;
            file.red[p.title] = new Set();
          } else if (request.appendDimension) {
            const r = request.appendDimension,
              title = Object.keys(file.ids).find(
                (t) => file.ids[t] === r.sheetId,
              );
            file.rowCounts[title] += r.length;
          } else if (request.insertDimension) {
            const r = request.insertDimension.range,
              title = Object.keys(file.ids).find(
                (t) => file.ids[t] === r.sheetId,
              ),
              count = r.endIndex - r.startIndex;
            if (r.dimension === "COLUMNS") {
              for (const row of file.tables[title]) {
                while (row.length < r.startIndex) row.push("");
                row.splice(r.startIndex, 0, ...Array(count).fill(""));
              }
              continue;
            }
            file.tables[title].splice(
              r.startIndex,
              0,
              ...Array.from({ length: count }, () => []),
            );
            file.rowCounts[title] += count;
            file.red[title] = new Set(
              [...(file.red[title] || [])].map((n) =>
                n - 1 >= r.startIndex ? n + count : n,
              ),
            );
          } else if (request.updateCells) {
            const r = request.updateCells,
              title = Object.keys(file.ids).find(
                (t) => file.ids[t] === r.start.sheetId,
              );
            r.rows.forEach((row, i) => {
              file.tables[title][r.start.rowIndex + i] ??= [];
              row.values.forEach((cell, j) => {
                const v = cell.userEnteredValue;
                const formula =
                  /^=HYPERLINK\("((?:""|[^"])*)"(?:,"((?:""|[^"])*)")?\)$/i.exec(
                    v?.formulaValue || "",
                  );
                const targetRow = file.tables[title][r.start.rowIndex + i];
                const column = (r.start.columnIndex || 0) + j;
                if (targetRow.__links) delete targetRow.__links[column];
                if (formula) {
                  if (!targetRow.__links)
                    Object.defineProperty(targetRow, "__links", {
                      value: {},
                      configurable: true,
                    });
                  targetRow.__links[column] = formula[1].replace(/""/g, '"');
                }
                file.tables[title][r.start.rowIndex + i][
                  (r.start.columnIndex || 0) + j
                ] = formula
                  ? (formula[2] ?? formula[1]).replace(/""/g, '"')
                  : (v?.numberValue ?? v?.stringValue ?? v?.formulaValue ?? "");
              });
            });
          } else if (request.repeatCell) {
            const r = request.repeatCell,
              color = r.cell?.userEnteredFormat?.backgroundColor;
            const title = Object.keys(file.ids).find(
              (t) => file.ids[t] === r.range.sheetId,
            );
            if (
              color &&
              color.red > (color.green || 0) + 0.1 &&
              color.red > (color.blue || 0) + 0.1 &&
              (r.range.startColumnIndex || 0) <= 4 &&
              (r.range.endColumnIndex || 15) > 4
            ) {
              file.red[title] ||= new Set();
              for (
                let row = r.range.startRowIndex;
                row < r.range.endRowIndex;
                row++
              )
                file.red[title].add(row + 1);
            }
          } else if (request.copyPaste) {
            if (
              ["PASTE_FORMAT", "PASTE_DATA_VALIDATION"].includes(
                request.copyPaste.pasteType,
              )
            )
              continue;
            const r = request.copyPaste,
              source = Object.keys(file.ids).find(
                (t) => file.ids[t] === r.source.sheetId,
              ),
              target = Object.keys(file.ids).find(
                (t) => file.ids[t] === r.destination.sheetId,
              ),
              values = clone(
                file.tables[source].slice(
                  r.source.startRowIndex,
                  r.source.endRowIndex,
                ),
              );
            for (let i = 0; i < values.length; i++) {
              file.tables[target][r.destination.startRowIndex + i] = values[i];
              if (file.red[source]?.has(r.source.startRowIndex + i + 1)) {
                file.red[target] ??= new Set();
                file.red[target].add(r.destination.startRowIndex + i + 1);
              }
            }
          } else if (request.sortRange) {
            const r = request.sortRange,
              title = Object.keys(file.ids).find(
                (t) => file.ids[t] === r.range.sheetId,
              );
            const start = r.range.startRowIndex,
              end = r.range.endRowIndex,
              column = r.sortSpecs[0].dimensionIndex;
            const ordered = file.tables[title]
              .slice(start, end)
              .map((values, index) => ({
                values,
                red: file.red[title]?.has(start + index + 1),
              }))
              .sort(
                (a, b) =>
                  (r.sortSpecs[0].sortOrder === "DESCENDING" ? -1 : 1) *
                  String(a.values[column] || "").localeCompare(
                    String(b.values[column] || ""),
                  ),
              );
            file.tables[title].splice(
              start,
              end - start,
              ...ordered.map((row) => row.values),
            );
            const reds = new Set(
              [...(file.red[title] || [])].filter(
                (row) => row <= start || row > end,
              ),
            );
            ordered.forEach((row, index) => {
              if (row.red) reds.add(start + index + 1);
            });
            file.red[title] = reds;
          } else if (request.deleteSheet) {
            const title = Object.keys(file.ids).find(
              (t) => file.ids[t] === request.deleteSheet.sheetId,
            );
            if (!title) throw Error("Fixture sheet not found for deletion");
            delete file.tables[title];
            delete file.ids[title];
            delete file.rowCounts[title];
            delete file.red[title];
          } else if (request.deleteDimension) {
            const r = request.deleteDimension.range,
              title = Object.keys(file.ids).find(
                (t) => file.ids[t] === r.sheetId,
              );
            file.tables[title].splice(r.startIndex, r.endIndex - r.startIndex);
            file.red[title] = new Set(
              [...(file.red[title] || [])]
                .filter(
                  (row) => row - 1 < r.startIndex || row - 1 >= r.endIndex,
                )
                .map((row) =>
                  row - 1 >= r.endIndex
                    ? row - (r.endIndex - r.startIndex)
                    : row,
                ),
            );
            file.rowCounts[title] -= r.endIndex - r.startIndex;
          } else throw Error("Unexpected fixture layout mutation");
        }
      } catch (error) {
        Object.assign(file, backup, { red: redBackup });
        throw error;
      }
      // Simulate the narrow row-number output of the search helper, not general formula evaluation.
      for (const [title, rows] of Object.entries(file.tables)) {
        if (
          !title.startsWith("_Workfolio_Search_") ||
          typeof rows[1]?.[0] !== "string" ||
          !rows[1][0].startsWith("=ARRAYFORMULA")
        )
          continue;
        const formula = rows[1][0],
          terms = rows.map(row => String(row[3] ?? "").toLowerCase()).filter(Boolean);
        const sources = [
          ...new Set(
            [...formula.matchAll(/'((?:[^']|'')+)'!E2:E\d+/g)].map((match) =>
              match[1].replace(/''/g, "'"),
            ),
          ),
        ];
        const page = /limit (\d+) offset (\d+)/.exec(formula);
        const matches = [];
        sources.forEach((source, index) => {
          const sourceRows = file.tables[source] || [];
          for (let at = sourceRows.length - 1; at >= 1; at--) {
            const row = sourceRows[at];
            if (
              row[4] &&
              terms.every(term => [row[2], row[3], row[6], row[4]]
                .map((v) => String(v ?? ""))
                .join(" ")
                .toLowerCase()
                .includes(term))
            )
              matches.push([index + 1, at + 1]);
          }
        });
        const found = matches.slice(
          Number(page[2]),
          Number(page[2]) + Number(page[1]),
        );
        file.tables[title] = [rows[0], ...(found.length ? found : [[0, 0]])];
      }
      file.version++;
      return {};
    }
    const at = pathname.indexOf("/values/");
    if (at >= 0) {
      const append = pathname.endsWith(":append"),
        range = a1(pathname.slice(at + 8).replace(/:append$/, "")),
        rows = file.tables[range.title];
      if (append) {
        const start = rows.length;
        rows.push(...clone(body.values));
        file.rowCounts[range.title] = Math.max(
          file.rowCounts[range.title],
          rows.length,
        );
        file.version++;
        return {
          updates: {
            updatedRange:
              "'" +
              range.title.replace(/'/g, "''") +
              "'!A" +
              (start + 1) +
              ":O" +
              rows.length,
          },
        };
      }
      this.valueCalls++;
      if (this.failAt === this.valueCalls)
        throw Error("Fixture connection interrupted");
      if (range.end - range.start > this.failLargeAbove && range.last >= 5)
        throw Error("API response exceeds 2 MB.");
      const values = rows
        .slice(range.start, range.end)
        .map((row) => row.slice(range.first, range.last + 1));
      while (
        values.length &&
        !values[values.length - 1].some((cell) => cell !== "" && cell != null)
      )
        values.pop();
      return { values };
    }
    return {
      ...(parsed.searchParams.get("fields")?.includes("namedRanges") ? {namedRanges: clone(file.namedRanges)} : {}),
      sheets: Object.keys(file.tables).map((title) => ({
        ...(parsed.searchParams.get("fields")?.includes("conditionalFormats") ? {conditionalFormats: clone(file.conditionalFormats[title] || [])} : {}),
        ...(parsed.searchParams.get("fields")?.includes("protectedRanges") ? {
          protectedRanges: file.protectedRanges.filter(range => range.range.sheetId === file.ids[title]),
        } : {}),
        properties: {
          title,
          sheetId: file.ids[title],
          gridProperties: { rowCount: file.rowCounts[title], columnCount: 26 },
        },
      })),
    };
  };
}
module.exports = { NativeSheetsFixture };
