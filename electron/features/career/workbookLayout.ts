import { jobRuleReasons } from "../../../shared/careerRules";
import ExcelJS from "exceljs";
import type { CareerProfile, CareerApplication } from "../../../shared/career";
import { paymentPeriod, profileToday } from "../../../shared/careerWorkbook";
import { applicationRow, logHeaders } from "./tabular";
const fill = (argb: string): ExcelJS.Fill => ({
  type: "pattern",
  pattern: "solid",
  fgColor: { argb },
});
const blue = "FF4285F4",
  paleBlue = "FFE8F0FE",
  purple = "FF8986E8",
  palePurple = "FFE9E7FA";
export function infoRows(p: CareerProfile, dob = "") {
  return [
    ["Name:", p.name],
    ["Preferred Name:", p.preferredName],
    ["Email:", p.email],
    ["Current company:", p.currentCompany],
    ["Street address:", p.street],
    ["City, state:", [p.city, p.state].filter(Boolean).join(", ")],
    ["Postal Code:", p.postalCode],
    ["Phone:", p.phone],
    ["LinkedIn Profile:", p.linkedin],
    ["Github Link:", p.github],
    [
      "School:",
      p.educationRecords.map((e) => e.school).join("; ") || p.education,
    ],
    ["Ethnicity:", p.ethnicity],
    ["SSN (last 4):", p.ssnLast4],
    ["DOB:", dob],
    ["Notice Period:", p.noticePeriod],
    ["Degree:", p.educationRecords.map((e) => e.degree).join("; ") || p.degree],
    [
      "Discipline:",
      p.educationRecords.map((e) => e.discipline).join("; ") || p.discipline,
    ],
    [
      "Education Date:",
      p.educationRecords.map((e) => e.dates).join("; ") || p.educationDates,
    ],
    ["Time zone:", p.timezone],
    ['Salary range:',p.salaryMin+' - '+p.salaryMax],
    ['Base Salary:',p.salaryMin],
    ['Bid Prompt:',p.tailoringPrompt],
  ];
}
function clear(sheet: ExcelJS.Worksheet, columns: number) {
  for (const range of [...(sheet.model.merges || [])])
    sheet.unMergeCells(range);
  for (let r = 1; r <= sheet.rowCount; r++)
    for (let c = 1; c <= columns; c++) sheet.getRow(r).getCell(c).value = null;
}
export function applyWorkbookLayout(
  book: ExcelJS.Workbook,
  p: CareerProfile,
  applications: CareerApplication[],
  dob = "",
) {
  const apps = applications.filter((a) => !a.excluded),
    period = paymentPeriod(p, apps),
    rejections = jobRuleReasons(p, apps);
  book.calcProperties.fullCalcOnLoad = true;
  const overview = book.getWorksheet("Overview")!,
    blacklist = book.getWorksheet("Blacklist")!,
    logs = book.getWorksheet("Logs")!,
    info = book.getWorksheet("Info")!;
  for (const [sheet, cols] of [
    [overview, 3],
    [blacklist, 5],
    [logs, 23],
    [info, 2],
  ] as [ExcelJS.Worksheet, number][]) {
    clear(sheet, cols);
    sheet.properties.defaultRowHeight = 16;
    sheet.properties.tabColor = { argb: sheet === blacklist ? purple : blue };
    sheet.views = [
      { state: "frozen", ySplit: sheet === logs ? 1 : 0, showGridLines: true },
    ];
  }
  overview.getRow(1).values = ["Date", p.preferredName || p.name];
  overview.getColumn(1).width = 20;
  overview.getColumn(2).width = 22;
  overview.getColumn(3).width = 15;
  const logApps = [...apps].sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt,
  );
  logs.getRow(1).values = logHeaders;
  for (let c = 1; c <= 15; c++) {
    logs.getCell(2, c).fill = fill("FF4A86DF");
    logs.getCell(2, c).value = "";
  }
  let row = 3,
    prior = "",
    num = 0;
  for (const a of logApps) {
    if (a.date !== prior) {
      prior = a.date;
      num = 0;
      logs.mergeCells(row, 2, row, 4);
      logs.getCell(row, 2).value = new Date(a.date + "T00:00:00Z");
      logs.getCell(row, 2).numFmt = "m/d/yyyy";
      logs.getCell(row, 2).alignment = { horizontal: "right" };
      for (let c = 1; c <= 15; c++) {
        logs.getCell(row, c).fill = fill("FF4A86DF");
        logs.getCell(row, c).font = { bold: true, name: "Arial", size: 11 };
      }
      row++;
    }
    const values = applicationRow(a, num++, p);
    values[1] = new Date(a.date + "T00:00:00Z") as any;
    if (a.lastRunAt) values[12] = new Date(a.lastRunAt) as any;
    logs.getRow(row).values = values;
    for (let c = 1; c <= 15; c++) {
      const cell = logs.getCell(row, c);
      cell.fill = fill(row % 2 ? paleBlue : "FFFFFFFF");
      cell.font = { name: "Arial", size: 10, color: { argb: "FF111111" } };
      cell.alignment = { vertical: "middle", wrapText: false };
    }
    logs.getCell(row, 2).numFmt = "m/d/yyyy";
    logs.getCell(row, 13).numFmt = "m/d/yyyy";
    for (const c of [5, 11, 12])
      if (values[c - 1]) {
        logs.getCell(row, c).value = {
          text: String(values[c - 1]),
          hyperlink: String(values[c - 1]),
        };
        logs.getCell(row, c).font = {
          name: "Arial",
          size: 10,
          underline: true,
          color: { argb: "FF1155CC" },
        };
      }
    if (rejections.get(a.id)?.length) {
      logs.getCell(row, 5).fill = fill("FFFF0000");
      logs.getCell(row, 5).font = { color: { argb: "FFFFFFFF" }, strike: true };
      logs.getCell(row, 5).note = rejections.get(a.id)!.join("; ");
    }
    logs.getCell(row, 7).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["AllowedTechStacks"],
    };
    logs.getCell(row, 9).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["ApplyStatuses"],
    };
    row++;
  }
  if (row > 50000) throw new Error("Logs exceeds 50,000 rows.");
  const last = Math.max(row, 50000);
  for (const [i, day] of period.days.entries()) {
    const r = i + 2;
    overview.getCell(r, 1).value = new Date(day.date + "T00:00:00Z");
    overview.getCell(r, 1).numFmt = "m/d/yyyy";
    overview.getCell(r, 2).value = {
      formula: `COUNTIFS('Logs'!$B$4:$B$${last},A${r},'Logs'!$I$4:$I$${last},"Applied")`,
      result: day.applied,
    };
    overview.getCell(r, 3).value = day.adjustment || null;
  }
  const total = period.days.length + 2;
  overview.getCell(total, 1).value = "Total";
  overview.getCell(total, 2).value = {
    formula: `SUM(B2:B${total - 1})+SUM(C2:C${total - 1})`,
    result: period.count,
  };
  overview.getCell(total + 2, 2).value = {
    formula: `B${total}*${p.bidRate}`,
    result: period.fee,
  };
  overview.getCell(total + 2, 2).numFmt = '"$"0.00';
  overview.getCell(total + 2, 2).note =
    `Fee = applied count plus adjustments × $${p.bidRate} per job.`;
  overview.removeConditionalFormatting((cf: { ref: string }) =>
    /^B2:B\d+$/.test(cf.ref),
  );
  overview.addConditionalFormatting({
    ref: `B2:B${total - 1}`,
    rules: [
      {
        type: "colorScale",
        priority: 1,
        cfvo: [
          { type: "num", value: 0 },
          { type: "num", value: 25 },
          { type: "num", value: 50 },
        ],
        color: [
          { argb: "FFF9CB9C" },
          { argb: "FFE69138" },
          { argb: "FF3CB57A" },
        ],
      },
    ],
  });
  const activeTemp = p.blacklist.filter(
      (b) =>
        (b.scope === "temporary" || b.until) &&
        (!b.until || b.until >= profileToday(p)),
    ),
    specific = p.blacklist.filter((b) => b.scope !== "temporary" && !b.until);
  blacklist.getRow(1).values = ["Company"];
  blacklist.getColumn(6).hidden = true;
  blacklist.getRow(2).values = [
    "Global blacklist",
    "Profile blacklist",
    "Temporary blacklist",
    "",
    "Allowed Tech Stacks",
  ];
  for (
    let i = 0;
    i <
    Math.max(
      p.globalBlacklist.length,
      specific.length,
      activeTemp.length,
      p.allowedStacks.length,
      1,
    );
    i++
  ) {
    blacklist.getRow(i + 3).values = [
      p.globalBlacklist[i] || "",
      specific[i]?.company || "",
      activeTemp[i]?.company || "",
      "",
      p.allowedStacks[i] || "",
      activeTemp[i]?.until || "",
    ];
    for (let c = 1; c <= 5; c++)
      blacklist.getCell(i + 3, c).fill = fill(i % 2 ? "FFFFFFFF" : palePurple);
    if (activeTemp[i]?.until)
      blacklist.getCell(i + 3, 3).note = "Expires " + activeTemp[i].until;
  }
  const names: Record<string, string> = {
    GlobalBlacklist: "'Blacklist'!$A$3:$A$1000",
    ProfileBlacklist: "'Blacklist'!$B$3:$B$1000",
    TemporaryBlacklist: "'Blacklist'!$C$3:$C$1000",
    BlacklistCompanies: "'Blacklist'!$A$3:$C$1000",
    AllowedTechStacks: "'Blacklist'!$E$3:$E$1000",
    ApplyStatuses: "'Logs'!$Y$2:$Y$30",
  };
  const prefix =
    (p.preferredName || p.name).replace(/[^a-z0-9]/gi, "").toLowerCase() ||
    "profile";
  names[prefix + "blacklist"] = names.BlacklistCompanies;
  names[prefix + "allowedstacklist"] = names.AllowedTechStacks;
  for (const [name, range] of Object.entries(names)) {
    for (const previous of book.definedNames.getRanges(name).ranges)
      book.definedNames.remove(previous, name);
    book.definedNames.add(range, name);
  }
  const expressions = [
    `ISNUMBER(SEARCH("micro1",E2))`,
    `AND($E2<>"",COUNTIF($E$2:$E2,$E2)>1)`,
    `AND($C2<>"",$D2<>"",COUNTIFS($C$2:$C2,$C2,$D$2:$D2,$D2)>1)`,
    `COUNTIF(BlacklistCompanies,$D2)>0`,
    `AND($D2<>"",COUNTIF($D$2:$D2,$D2)>3)`,
    `AND($G2<>"",COUNTA(AllowedTechStacks)>0,SUMPRODUCT(--(LEN(AllowedTechStacks)>0),--(LEFT(LOWER($G2),LEN(AllowedTechStacks))=LOWER(AllowedTechStacks)))=0)`,
  ];
  logs.removeConditionalFormatting(
    (cf: { ref: string }) => cf.ref === "E2:E50000",
  );
  logs.addConditionalFormatting({
    ref: "E2:E50000",
    rules: expressions.map((formula, i) => ({
      type: "expression" as const,
      priority: i + 1,
      formulae: [formula],
      style: {
        fill: fill("FFFF0000"),
        font: { color: { argb: "FFFFFFFF" }, strike: true },
      },
    })),
  });
  const statuses = [
    "Applied",
    "Not Applied",
    "Invalid",
    "Limit reached for application",
    "Expired",
    "Application was flagged Spam",
    "Indeed violation",
    "Already Applied",
    "Site maintenance",
    "Need 2 refs",
    "Need Video Recording",
  ];
  statuses.forEach((status, i) => (logs.getCell(i + 2, 25).value = status));
  for (let c = 16; c <= 25; c++) logs.getColumn(c).hidden = true;
  const widths = [6, 14, 46, 29, 42, 42, 18, 25, 29, 24, 36, 36, 15, 25, 14];
  widths.forEach((w, i) => (logs.getColumn(i + 1).width = w));
  logs.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, row - 1), column: 15 },
  };
  info.getRow(1).values = ["", ""];
  infoRows(p, dob).forEach((values, i) => {
    info.getRow(i + 2).values = values;
    info.getCell(i + 2, 1).font = { bold: true, name: "Arial", size: 10 };
  });
  info.getColumn(3).width = 4;
  for (let r = 1; r <= infoRows(p, dob).length + 3; r++)
    info.getCell(r, 3).fill = fill(blue);
  for (let c = 1; c <= 3; c++)
    info.getCell(infoRows(p, dob).length + 3, c).fill = fill(blue);
  info.getColumn(1).width = 23;
  info.getColumn(2).width = 79;
  blacklist.columns.forEach(
    (c, i) => (c.width = i === 3 ? 4 : i === 4 ? 25 : 32),
  );
  for (const sheet of [overview, logs, info])
    for (let c = 1; c <= (sheet === logs ? 15 : sheet === info ? 2 : 2); c++) {
      sheet.getCell(1, c).fill = fill(blue);
      sheet.getCell(1, c).font = {
        bold: true,
        name: "Arial",
        size: 11,
        color: { argb: "FF000000" },
      };
    }
  for (let c = 1; c <= 5; c++) {
    blacklist.getCell(1, c).fill = fill(purple);
    blacklist.getCell(1, c).font = { bold: true, name: "Arial", size: 11 };
  }
  for (let c = 1; c <= 2; c++) {
    overview.getCell(total, c).fill = fill(blue);
    overview.getCell(total, c).font = { bold: true };
  }
}
