import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({ BrowserWindow: class {}, safeStorage: {} }));
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  profileSchema,
  applicationSchema,
  generatedSchema,
  privateSchema,
} from "../../shared/career";
import { paymentPeriod, displayDate } from "../../shared/careerWorkbook";
import { applyWorkbookLayout } from "../../electron/features/career/workbookLayout";
import { excludedClipboardLinks } from "../../electron/features/career/clipboard";
import { normalizeTemplate } from "../../electron/features/career/templateImport";
import { renderDocument } from "../../electron/features/career/documents";
import {
  importLogRows,
  parseTsv,
  applicationRow,
} from "../../electron/features/career/tabular";
import { CareerRepository } from "../../electron/features/career/repository";
import { CareerWorkbook } from "../../electron/features/career/workbook";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
const profile = () =>
  profileSchema.parse({
    id: randomUUID(),
    name: "Example Profile",
    preferredName: "Example",
    payPeriodStart: "2026-10-12",
    createdAt: 1,
    updatedAt: 1,
    ssnLast4: "0059",
  });
const job = (profileId: string, date: string, status = "Applied") =>
  applicationSchema.parse({
    id: randomUUID(),
    profileId,
    date,
    title: "Engineer",
    company: "Example Co",
    url: "https://example.com/job/" + randomUUID(),
    status,
    createdAt: 1,
    updatedAt: 1,
  });
it("counts only Applied jobs in a selectable one/two-week payment period, including explicit adjustments", () => {
  const p = profile(),
    apps = [
      job(p.id, "2026-10-12"),
      job(p.id, "2026-10-12", "Expired"),
      job(p.id, "2026-10-13", "Interview"),
      job(p.id, "2026-10-19"),
      { ...job(p.id, "2026-10-14"), excluded: true },
    ];
  const weekly = paymentPeriod(p, apps);
  expect(weekly.days).toHaveLength(5);
  expect(weekly.count).toBe(1);
  expect(weekly.fee).toBe(0.05);
  const biweekly = paymentPeriod(
    {
      ...p,
      payPeriodWeeks: 2,
      paymentAdjustments: [{ date: "2026-10-12", count: -1 }],
    },
    apps,
  );
  expect(biweekly.days).toHaveLength(10);
  expect(biweekly.count).toBe(1);
  expect(biweekly.days.at(-1)?.date).toBe("2026-10-23");
  expect(displayDate("2026-10-09")).toBe("10/9/2026");
});
it("retains the reference layout, named blacklist ranges, true dates, fee formulas and exact color-scale thresholds after saving/reopening", async () => {
  const p = {
      ...profile(),
      globalBlacklist: ["Global Co"],
      blacklist: [
        {
          company: "Profile Co",
          until: "",
          reason: "",
          scope: "profile" as const,
        },
        {
          company: "Temp Co",
          until: "2027-01-01",
          reason: "",
          scope: "temporary" as const,
        },
      ],
      allowedStacks: ["Python"],
    },
    book = new ExcelJS.Workbook();
  for (const name of ["Overview", "Blacklist", "Logs", "Info"])
    book.addWorksheet(name);
  applyWorkbookLayout(book, p, [job(p.id, "2026-10-12")]);
  const roundtrip = new ExcelJS.Workbook();
  await roundtrip.xlsx.load(await book.xlsx.writeBuffer());
  expect(roundtrip.getWorksheet("Logs")!.getCell("B4").value).toBeInstanceOf(
    Date,
  );
  expect(roundtrip.getWorksheet("Logs")!.getCell("B4").numFmt).toBe("m/d/yyyy");
  expect(roundtrip.getWorksheet("Logs")!.getColumn(16).hidden).toBe(true);
  expect(roundtrip.definedNames.getRanges("BlacklistCompanies").ranges).toEqual(
    ["Blacklist!$A$3:$C$1000"],
  );
  expect(roundtrip.definedNames.getRanges("AllowedTechStacks").ranges).toEqual([
    "Blacklist!$E$3:$E$1000",
  ]);
  expect(roundtrip.getWorksheet("Overview")!.getCell("B2").value).toMatchObject(
    { result: 1, formula: expect.stringContaining("COUNTIFS") },
  );
  expect(roundtrip.getWorksheet("Overview")!.getCell("B9").value).toMatchObject(
    { result: 0.05, formula: "B7*0.05" },
  );
  const cf = (roundtrip.getWorksheet("Overview")!.model as any)
    .conditionalFormattings[0];
  expect(cf.rules[0].cfvo.map((x: any) => x.value)).toEqual([0, 25, 50]);
  const info = roundtrip.getWorksheet("Info")!;
  expect(info.getCell("B14").value).toBe("0059");
  expect(
    Array.from(
      { length: info.rowCount },
      (_, i) => info.getCell(i + 1, 1).text,
    ).join(" "),
  ).toMatch(/Salary range:.*Base Salary:.*Bid Prompt:/);
});
it("excludes only red or struck-through application links in rich clipboard data and accepts headerless fifteen-column rows", () => {
  const p = profile(),
    a = job(p.id, "2026-10-12"),
    b = job(p.id, "2026-10-12"),
    c = job(p.id, "2026-10-12");
  const tr = (a: typeof b, style: string) =>
    '<tr><td>1</td><td>10/12/2026</td><td>Engineer</td><td>Co</td><td style="' +
    style +
    '"><a href="' +
    a.url +
    '">' +
    a.url +
    '</a></td><td/><td style="background:red">Python</td></tr>';
  const excluded = excludedClipboardLinks(
    "<table>" +
      tr(a, "color:#ff0000") +
      tr(b, "text-decoration:line-through") +
      tr(c, "color:#1155cc") +
      "</table>",
  );
  expect([...excluded]).toEqual([a.url, b.url]);
  const imported = importLogRows(
    p.id,
    [a, b, c].map((row, i) => applicationRow(row, i).slice(0, 15)),
    [],
    { excluded },
  );
  expect(imported).toHaveLength(1);
  expect(imported[0].url).toBe(c.url);
});
it("excludes red/struck-through XLSX link cells without excluding a red tech-stack label", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-red-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (v) => v, open: (v) => v });
  try {
    const p = repo.saveProfile(profile()),
      a = repo.saveApplication(job(p.id, "2026-10-12")),
      b = repo.saveApplication({
        ...job(p.id, "2026-10-12"),
        title: "Different role",
        createdAt: 2,
      }),
      service = new CareerWorkbook(repo),
      file = path.join(root, "links.xlsx");
    await service.create(p.id, file);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    book.getWorksheet("Logs")!.getCell("E4").font = { strike: true };
    book.getWorksheet("Logs")!.getCell("G5").fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFFF0000" },
    };
    await book.xlsx.writeFile(file);
    expect(await service.pull(p.id)).toBe(1);
    expect(repo.application(p.id, a.id).excluded).toBe(true);
    expect(repo.application(p.id, b.id).excluded).toBe(false);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("converts supplied Apps Script placeholders without executing script and repeats all profile employment entries", () => {
  const original =
      '<html><head><style>@page{size:letter} .name{color:#2f5fa7}</style></head><body><h1><?= data.candidateName ?></h1><div class="section"><div class="section-title">Experience</div><div>Hardcoded Company <?!= data.companyExperience1Html ?></div><? if (data.projectName1) { ?>bad<? } ?></div><div class="section"><div class="section-title">Education</div><div>Wrong school</div></div></body></html>',
    template = normalizeTemplate(original, "resume");
  expect(template).not.toContain("<?");
  expect(template).not.toContain("Hardcoded Company");
  for (const length of [3, 4]) {
    const p = profile(),
      experience = Array.from({ length }, (_, i) => ({
        company: "Company " + i,
        role: "Engineer " + i,
        dates: "2020–2024",
        bullets: ["Verified achievement " + i],
      })),
      result = generatedSchema.parse({
        summary: "Actual career",
        skills: ["Python"],
        experience,
        education: ["Correct School"],
        coverLetter: "Body",
        score: 80,
        strengths: [],
        gaps: [],
      }),
      html = renderDocument(
        p,
        job(p.id, "2026-10-12"),
        result,
        "resume",
        template,
      );
    expect(html).toContain("@page");
    for (const row of experience) expect(html).toContain(row.company);
    expect(html).toContain("Correct School");
    expect(html).not.toContain("Wrong school");
  }
  expect(privateSchema.parse({ ssn: "000-00-0059" }).ssn).toBe("0059");
});
