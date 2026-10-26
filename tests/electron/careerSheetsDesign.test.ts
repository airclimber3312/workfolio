import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({ BrowserWindow: class {}, safeStorage: {} }));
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
import { excludedClipboardLinks } from "../../electron/features/career/clipboard";
import { normalizeTemplate } from "../../electron/features/career/templateImport";
import { renderDocument } from "../../electron/features/career/documents";
import {
  importLogRows,
  parseTsv,
  applicationRow,
} from "../../electron/features/career/tabular";
import { CareerRepository } from "../../electron/features/career/repository";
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
it("marks red or struck-through application links without dropping copied rows in rich clipboard data and accepts headerless fifteen-column rows", () => {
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
  expect(imported).toHaveLength(3);
  expect(imported.filter((row) => row.excluded).map((row) => row.url)).toEqual([
    a.url,
    b.url,
  ]);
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
  expect(privateSchema.parse({ ssn: "000-00-0059" }).ssn).toBe("000000059");
});
