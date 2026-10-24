import ExcelJS from "exceljs";
import {quotedTab} from "./sheetTabs";
const color = (argb: string) => ({
  red: parseInt(argb.slice(-6, -4), 16) / 255,
  green: parseInt(argb.slice(-4, -2), 16) / 255,
  blue: parseInt(argb.slice(-2), 16) / 255,
});
export function googleLayoutRequests(book: ExcelJS.Workbook, metadata: any, titles:Record<string,string>={}) {
  const requests: any[] = [];
  const ids = new Map<string, number>(
    (metadata.sheets || []).map((s: any) => [
      s.properties.title,
      s.properties.sheetId,
    ]),
  );
  for (const sheet of book.worksheets) {
    const sheetId = ids.get(sheet.name);
    if (sheetId === undefined)
      throw new Error("Google workbook is missing " + sheet.name);
    const dimensions=(metadata.sheets||[]).find((s:any)=>s.properties.sheetId===sheetId)?.properties.gridProperties;
    const requiredRows=Math.max(sheet.rowCount,['Logs','Blacklist'].includes(sheet.name)?50000:1);
    if(dimensions&&((dimensions.rowCount||0)<requiredRows||(dimensions.columnCount||0)<25))requests.push({updateSheetProperties:{properties:{sheetId,gridProperties:{rowCount:Math.max(dimensions.rowCount||0,requiredRows),columnCount:Math.max(dimensions.columnCount||0,25)}},fields:'gridProperties.rowCount,gridProperties.columnCount'}});
    const columns =
      sheet.name === "Logs"
        ? 25
        : sheet.name === "Blacklist"
          ? 6
          : sheet.name === "Info"
            ? 3
            : 3;
    requests.push({
      unmergeCells: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: Math.max(sheet.rowCount, 1),
          startColumnIndex: 0,
          endColumnIndex: columns,
        },
      },
    });
    const rows = Array.from({ length: sheet.rowCount }, (_, r) => ({
      values: Array.from({ length: columns }, (_, c) => {
        const cell = sheet.getCell(r + 1, c + 1),
          v = cell.value;
        let userEnteredValue: any = { stringValue: "" };
        if (v instanceof Date)
          userEnteredValue = { numberValue: v.valueOf() / 86400000 + 25569 };
        else if (typeof v === "number") userEnteredValue = { numberValue: v };
        else if (typeof v === "string") userEnteredValue = { stringValue: v };
        else if (v && typeof v === "object" && "formula" in v)
          userEnteredValue = { formulaValue: "=" + (v.formula||" ").replace(/'?([A-Za-z]+)'?!/g,(reference,tab)=>titles[tab]?quotedTab(titles[tab])+"!":reference) };
        else if (v && typeof v === "object" && "text" in v)
          userEnteredValue = { stringValue: v.text };
        const font = cell.font,
          fill = cell.fill as ExcelJS.FillPattern | undefined,
          userEnteredFormat: any = {
            textFormat: {
              fontFamily: "Arial",
              fontSize: font?.size || 10,
              bold: font?.bold || false,
            },
          };
        if (font?.color?.argb)
          userEnteredFormat.textFormat.foregroundColor = color(
            String(font.color.argb),
          );
        if (fill?.fgColor?.argb)
          userEnteredFormat.backgroundColor = color(String(fill.fgColor.argb));
        if (v instanceof Date)
          userEnteredFormat.numberFormat = {
            type: "DATE",
            pattern: "M/d/yyyy",
          };
        else if (cell.numFmt?.includes("$"))
          userEnteredFormat.numberFormat = {
            type: "CURRENCY",
            pattern: '"$"0.00',
          };
        return { userEnteredValue, userEnteredFormat };
      }),
    }));
    requests.push(
      {
        updateCells: {
          range: {
            sheetId,
            startRowIndex: 0,
            startColumnIndex: 0,
            endColumnIndex: columns,
          },
          rows,
          fields: "userEnteredValue,userEnteredFormat",
        },
      },
      {
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
          fields: "gridProperties.frozenRowCount",
        },
      },
    );
    for (const merge of sheet.model.merges || []) {
      const match = /([A-Z]+)(\d+):([A-Z]+)(\d+)/.exec(merge)!;
      requests.push({
        mergeCells: {
          range: {
            sheetId,
            startRowIndex: Number(match[2]) - 1,
            endRowIndex: Number(match[4]),
            startColumnIndex: column(match[1]),
            endColumnIndex: column(match[3]) + 1,
          },
          mergeType: "MERGE_ALL",
        },
      });
    }
    if (sheet.name === "Logs")
      requests.push({
        updateDimensionProperties: {
          range: {
            sheetId,
            dimension: "COLUMNS",
            startIndex: 15,
            endIndex: 25,
          },
          properties: { hiddenByUser: true },
          fields: "hiddenByUser",
        },
      });
  }
  const logsId = ids.get("Logs")!,
    oldLogRules =
      (metadata.sheets || []).find((s: any) => s.properties.sheetId === logsId)
        ?.conditionalFormats || [];
  for (let i = oldLogRules.length - 1; i >= 0; i--)
    if (
      oldLogRules[i].ranges?.some(
        (r: any) => r.startColumnIndex === 4 && r.endColumnIndex === 5,
      )
    )
      requests.push({
        deleteConditionalFormatRule: { sheetId: logsId, index: i },
      });
  const formulas = [
    'ISNUMBER(SEARCH("micro1",E2))',
    'AND($E2<>"",COUNTIF($E$2:$E2,$E2)>1)',
    'AND($C2<>"",$D2<>"",COUNTIFS($C$2:$C2,$C2,$D$2:$D2,$D2)>1)',
    "COUNTIF(BlacklistCompanies,$D2)>0",
    'AND($D2<>"",COUNTIF($D$2:$D2,$D2)>3)',
    'AND($G2<>"",COUNTA(AllowedTechStacks)>0,SUMPRODUCT(--(LEN(AllowedTechStacks)>0),--(LEFT(LOWER($G2),LEN(AllowedTechStacks))=LOWER(AllowedTechStacks)))=0)',
  ];
  formulas.forEach((formula, index) =>
    requests.push({
      addConditionalFormatRule: {
        index,
        rule: {
          ranges: [
            {
              sheetId: logsId,
              startRowIndex: 1,
              endRowIndex: 50000,
              startColumnIndex: 4,
              endColumnIndex: 5,
            },
          ],
          booleanRule: {
            condition: {
              type: "CUSTOM_FORMULA",
              values: [{ userEnteredValue: "=" + formula }],
            },
            format: {
              backgroundColor: { red: 1 },
              textFormat: {
                foregroundColor: { red: 1, green: 1, blue: 1 },
                strikethrough: true,
              },
            },
          },
        },
      },
    }),
  );
  const ownNames = new Set(book.definedNames.model.map((n) => n.name));
  for (const name of metadata.namedRanges || [])
    if (ownNames.has(name.name))
      requests.push({ deleteNamedRange: { namedRangeId: name.namedRangeId } });
  for (const named of book.definedNames.model) {
    const range = named.ranges[0],
      m = /^'?([^'!]+)'?!\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(range);
    if (m)
      requests.push({
        addNamedRange: {
          namedRange: {
            name: named.name,
            range: {
              sheetId: ids.get(m[1]),
              startRowIndex: Number(m[3]) - 1,
              endRowIndex: Number(m[5]),
              startColumnIndex: column(m[2]),
              endColumnIndex: column(m[4]) + 1,
            },
          },
        },
      });
  }
  const overview = book.getWorksheet("Overview")!,
    sheetId = ids.get("Overview");
  const old =
    (metadata.sheets || []).find((s: any) => s.properties.sheetId === sheetId)
      ?.conditionalFormats || [];
  for (let i = old.length - 1; i >= 0; i--)
    if (old[i].gradientRule)
      requests.push({ deleteConditionalFormatRule: { sheetId, index: i } });
  requests.push({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [
          {
            sheetId,
            startRowIndex: 1,
            endRowIndex: overview.rowCount - 3,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
        ],
        gradientRule: {
          minpoint: { type: "NUMBER", value: "0", color: color("FFF9CB9C") },
          midpoint: { type: "NUMBER", value: "25", color: color("FFE69138") },
          maxpoint: { type: "NUMBER", value: "50", color: color("FF3CB57A") },
        },
      },
    },
  });
  return requests;
}
function column(letters: string) {
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
}
