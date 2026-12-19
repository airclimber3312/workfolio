import { CareerSheetCache } from "../../electron/features/career/sheetCache";
import { createRequire } from "node:module";
const { NativeSheetsFixture } = createRequire(import.meta.url)(
  "../../scripts/native-sheets-fixture.cjs",
);
import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { NativeCareerSheets } from "../../electron/features/career/nativeSheets";
import { profileSchema, applicationSchema, generatedSchema } from "../../shared/career";
import { visibleLogHeaders } from "../../shared/careerWorkbook";
import { defaultProfileFields } from "../../shared/careerProfileFields";
const disposers: (() => void)[] = [];
const headerRead = (url: string) => url.includes("/values:batchGet") && new URL(url).searchParams.getAll("ranges").every(range => /!A1:Q1$/.test(range));
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-gsheet-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, {
      seal: (s) => "sealed:" + Buffer.from(s).toString("base64"),
      open: (s) => Buffer.from(s.slice(7), "base64").toString(),
    });
  disposers.push(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const p = repo.saveProfile(
    profileSchema.parse({
      id: randomUUID(),
      name: "Example",
      sheetId: "native-sheet",
      driveFolderId: "drive-folder",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const names = [
    "Overview",
    "O'Neil - Blacklist",
    "O'Neil - Links",
    "O'Neil - Info",
  ];
  const tables: Record<string, any[][]> = {
    Overview: [
      ["Date", "Applied"],
      ["10/24/2026", 2],
      ["Total", 2],
      ["Fee", "$0.10"],
    ],
    [names[1]]: [
      ["Company", "", "", "", ""],
      ["Common", "Profile", "Temporary", "", "Allowed Tech Stacks"],
      ["Shared Co", "Profile Co", "Temp Co", "", "Python"],
    ],
    [names[2]]: [
      [...visibleLogHeaders],
      [null, "10/24/2026"],
      [
        1,
        "10/24/2026",
        "Engineer",
        "One",
        "https://example.com/one",
        "Job text",
        "Python",
        "JD: $140000 - $180000",
        "Applied",
        "",
        "",
        "",
        "",
        "",
        "Pending",
      ],
      [
        2,
        "10/24/2026",
        "Developer",
        "Two",
        "https://example.com/two",
        "Description",
        "React",
        "",
        "Not Applied",
      ],
      [
        3,
        "10/23/2026",
        "Engineer",
        "Three",
        "https://example.com/three",
        "Description",
        "Python",
        "",
        "Not Applied",
      ],
    ],
    [names[3]]: [
      ["", ""],
      ["Name:", "Example Person"],
      ["Preferred Name:", "Example"],
      ["Email:", "example@example.com"],
      ["City, state:", "Portland, OR"],
      ["DOB:", "01/02"],
      ["SSN:", "0059"],
      ["Password:", "test-only-password"],
      ["Bid Prompt:", "Use verified facts."],
      ["Custom answer:", "Keep me"],
    ],
  };
  const transport = new NativeSheetsFixture();
  tables["O'Neil - Links - old"] = [[...visibleLogHeaders]];
  transport.add("native-sheet", tables, { [names[2]]: [3, 5] });
  const request = vi.fn<
    (
      id: string,
      url: string,
      method?: string,
      body?: any,
      retry?: boolean,
    ) => Promise<any>
  >(transport.request);
  return {
    transport,
    root,
    db,
    repo,
    p,
    names,
    tables,
    request,
    service: new NativeCareerSheets(repo, { request } as any),
  };
}
it("checks current and archived Job Links from column E without refreshing or writing the workbook", async () => {
  const f = fixture();
  const archive = "O'Neil - Links - old";
  f.tables[archive].push([1, "10/01/2026", "Engineer", "Archive", "https://example.com/archived?utm_source=old"]);
  const known = await f.service.existingJobLinkUrls(f.p.id);
  expect([...known]).toEqual(["https://example.com/one", "https://example.com/two", "https://example.com/three", "https://example.com/archived"]);
  expect(f.request.mock.calls.map(([, url]) => new URL(url).searchParams.get("ranges")).filter(Boolean)).toEqual([
    expect.stringMatching(/Links'!E1:E\d+$/),
    expect.stringMatching(/Links - old'!E1:E\d+$/),
  ]);
  expect(f.request.mock.calls.every(([, , method]) => !method || method === "GET")).toBe(true);
  expect(f.repo.applications(f.p.id)).toEqual([]);
});

it("cleans up tracked document files after successful clear and delete operations", async () => {
  const f = fixture();
  const outputFolder = fs.mkdtempSync(path.join(f.root, "generated-"));
  f.repo.saveProfile({ ...f.p, outputFolder });
  await f.service.syncDate(f.p.id, "2026-10-24");
  const [first,second] = f.service.applications(f.p.id);
  const createFiles = (name: string) => {
    const pdf = path.join(outputFolder, name + ".pdf");
    const html = path.join(outputFolder, name + ".html");
    fs.writeFileSync(pdf, "test PDF");
    fs.writeFileSync(html, "test HTML");
    return { pdf, html };
  };
  const shared = createFiles("Resume");
  const cover = createFiles("CoverLetter");
  const otherCover = createFiles("OtherCoverLetter");
  const unrelated = createFiles("Untracked");
  const oldFirst = f.repo.saveApplication({ ...first, id: randomUUID() });
  const oldSecond = f.repo.saveApplication({ ...second, id: randomUUID() });
  const oldResume = createFiles("OldResume");
  const oldCover = createFiles("OldCover");
  for (const [job, file] of [[first, cover], [second, otherCover]] as const)
    f.repo.saveDocument({
      id: randomUUID(), profileId: f.p.id, applicationId: job.id, createdAt: 1,
      model: "test", result: generatedSchema.parse({}), resumeHtml: "", coverHtml: "",
      resumePath: shared.pdf, coverPath: file.pdf,
    });
  for (const [job, file] of [[oldFirst, oldResume], [oldSecond, oldCover]] as const)
    f.repo.saveDocument({
      id: randomUUID(), profileId: f.p.id, applicationId: job.id, createdAt: 1,
      model: "test", result: generatedSchema.parse({}), resumeHtml: "", coverHtml: "",
      resumePath: shared.pdf, coverPath: file.pdf,
    });

  await f.service.clearGenerationResults(f.p.id, [first.id], "salary");
  expect(fs.existsSync(cover.pdf)).toBe(true);
  await f.service.clearGenerationResults(f.p.id, [first.id], "documents");
  expect(fs.existsSync(cover.pdf)).toBe(false);
  expect(fs.existsSync(cover.html)).toBe(false);
  expect(fs.existsSync(oldResume.pdf)).toBe(false);
  expect(fs.existsSync(oldResume.html)).toBe(false);
  expect(fs.existsSync(shared.pdf)).toBe(true);
  expect(fs.existsSync(shared.html)).toBe(true);

  expect(await f.service.remove(f.p.id, [second.id])).toBe(1);
  for (const file of [shared.pdf, shared.html, otherCover.pdf, otherCover.html, oldCover.pdf, oldCover.html])
    expect(fs.existsSync(file)).toBe(false);
  expect(fs.existsSync(unrelated.pdf)).toBe(true);
  expect(fs.existsSync(unrelated.html)).toBe(true);
  expect(f.repo.documents(f.p.id)).toEqual([]);
  expect(f.repo.pendingGeneratedFiles(f.p.id)).toEqual({});
});

it("keeps local files when Sheets does not confirm deletion and retries incomplete cleanup", async () => {
  const f = fixture();
  const outputFolder = fs.mkdtempSync(path.join(f.root, "generated-"));
  f.repo.saveProfile({ ...f.p, outputFolder });
  await f.service.syncDate(f.p.id, "2026-10-24");
  const [job] = f.service.applications(f.p.id);
  const resumePath = path.join(outputFolder, "Resume.pdf");
  const htmlPath = path.join(outputFolder, "Resume.html");
  fs.writeFileSync(resumePath, "test PDF");
  fs.mkdirSync(htmlPath);
  f.repo.saveDocument({
    id: randomUUID(), profileId: f.p.id, applicationId: job.id, createdAt: 1,
    model: "test", result: generatedSchema.parse({}), resumeHtml: "", coverHtml: "", resumePath,
  });
  f.request.mockImplementation(async (...args) =>
    args[3]?.requests?.some((request: any) => request.deleteDimension) ? {} : f.transport.request(...args));
  await expect(f.service.remove(f.p.id, [job.id])).rejects.toThrow("did not confirm");
  expect(fs.existsSync(resumePath)).toBe(true);
  expect(f.repo.pendingGeneratedFiles(f.p.id)).toEqual({});

  await f.service.clearGenerationResults(f.p.id, [job.id], "documents");
  expect(fs.existsSync(resumePath)).toBe(false);
  expect(f.repo.pendingGeneratedFiles(f.p.id)).toEqual({ [resumePath]: outputFolder });
  fs.rmdirSync(htmlPath);
  fs.writeFileSync(htmlPath, "test HTML");
  await f.service.cleanGeneratedFiles(f.p.id);
  expect(fs.existsSync(htmlPath)).toBe(false);
  expect(f.repo.pendingGeneratedFiles(f.p.id)).toEqual({});
});

it.each([false, true])("fills saved document text and keeps shifted status columns safe (existing content columns: %s)", async extended => {
  const f = fixture();
  if (extended) for (const title of [f.names[2], "O'Neil - Links - old"]) {
    for (const row of f.tables[title]) { while (row.length < 12) row.push(""); row.splice(12, 0, "", ""); }
    f.tables[title][0][12] = "Resume Content"; f.tables[title][0][13] = "CoverLetter Content";
  }
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find(a => a.title === "Engineer")!;
  f.repo.saveDocument({ id: randomUUID(), profileId: f.p.id, applicationId: app.id, createdAt: 1, model: "test", result: generatedSchema.parse({}), resumeHtml: "<head><style>hidden</style></head><h1>Resume</h1><p>=SUM(1,2)</p>", coverHtml: "<p>Dear team &amp; hiring manager</p>" });
  await f.service.fillDocumentContents(f.p.id, [app.id]);
  const row = f.tables[f.names[2]][app.sheetRow - 1];
  expect(row.slice(12,14)).toEqual(["Resume\n\n=SUM(1,2)", "Dear team & hiring manager"]);
  f.request.mockClear();
  await f.service.updateApplications(f.p.id, [{
    ...f.repo.application(f.p.id, app.id), processingStatus: "Failed", error: "Salary generation failed",
    generationStatus: {tailor: "Done", salary: "Failed"},
  }], [12,13,14], undefined, true);
  expect(f.request.mock.calls.some(call => call[1].includes("/drive/v3/"))).toBe(false);
  expect(row[16]).toBe("Resume / cover letter: Done\nSalary: Failed");
  expect(f.request.mock.calls.some(call => call[3]?.requests?.some((request: any) =>
    request.repeatCell?.range.startColumnIndex === 16 && request.repeatCell.fields === "userEnteredFormat.wrapStrategy"))).toBe(true);
  expect(row[12]).toContain("=SUM(1,2)");
  await f.service.syncDate(f.p.id, "2026-10-24");
  const requestedRanges = f.request.mock.calls.flatMap(call => new URL(call[1]).searchParams.getAll("ranges"));
  expect(requestedRanges.some(range => /!O\d+:Q\d+$/.test(range))).toBe(true);
  expect(f.repo.application(f.p.id, app.id)).toMatchObject({
    processingStatus: "Failed", generationStatus: {tailor: "Done", salary: "Failed"},
  });
  await f.service.clearGenerationResults(f.p.id, [app.id], "salary");
  expect(row[12]).toContain("=SUM(1,2)");
  await f.service.clearGenerationResults(f.p.id, [app.id], "documents");
  expect(row.slice(10,17)).toEqual(["", "", "", "", "", "", "Resume / cover letter: Ready\nSalary: Ready"]);
});

it("reports missing and oversized document contents before changing the sheet", async () => {
  const f = fixture(); await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id)[0];
  await expect(f.service.fillDocumentContents(f.p.id, [app.id])).rejects.toThrow("Generate documents first");
  f.repo.saveDocument({ id: randomUUID(), profileId: f.p.id, applicationId: app.id, createdAt: 1, model: "test", result: generatedSchema.parse({}), resumeHtml: "x".repeat(50001), coverHtml: "Cover" });
  await expect(f.service.fillDocumentContents(f.p.id, [app.id])).rejects.toThrow("50,000-character");
  expect(f.tables[f.names[2]][0]).toEqual(visibleLogHeaders);
});

it.each([false, true])("writes 205 jobs in two bounded content requests, optionally with links: %s", async includeLinks => {
  const f = fixture();
  f.tables[f.names[2]].splice(1, Infinity, ...Array.from({ length: 205 }, (_, i) => [i + 1, "10/24/2026", "Job " + i, "Company " + i, "https://example.com/batch-" + i]));
  await f.service.syncDate(f.p.id, "2026-10-24");
  const apps = f.service.applications(f.p.id);
  expect(apps).toHaveLength(205);
  for (const app of apps) {
    f.repo.saveApplication({ ...app, resumeUrl: "https://example.com/resume/" + app.id, coverUrl: "https://example.com/cover/" + app.id });
    f.repo.saveDocument({ id: randomUUID(), profileId: f.p.id, applicationId: app.id, createdAt: 1, model: "test", result: generatedSchema.parse({}), resumeHtml: "<p>Resume " + app.title + "</p>", coverHtml: "<p>Cover " + app.title + "</p>" });
  }
  f.request.mockClear();
  await f.service.fillDocumentContents(f.p.id, apps.map(app => app.id), includeLinks);
  const writes = f.request.mock.calls.filter(call => call[1].includes("/values:batchUpdate"));
  expect(writes.map(call => call[3].data.length)).toEqual([200, 5]);
  expect(writes.every(call => call[3].valueInputOption === "RAW")).toBe(true);
  for (const app of apps) {
    const row = f.tables[f.names[2]][app.sheetRow - 1];
    expect(row.slice(12,14)).toEqual(["Resume " + app.title, "Cover " + app.title]);
    if (includeLinks) expect(row.slice(10,12)).toEqual(["https://example.com/resume/" + app.id, "https://example.com/cover/" + app.id]);
  }
  const reads = f.request.mock.calls.filter(call => call[1].includes("/values:batchGet") && !headerRead(call[1]));
  const ranges = reads.flatMap(call => new URL(call[1]).searchParams.getAll("ranges"));
  expect(ranges.filter(range => (includeLinks ? /!K\d+:N\d+$/ : /!M\d+:N\d+$/).test(range))).toHaveLength(205);
  expect(ranges.filter(range => /!B\d+:E\d+$/.test(range))).toHaveLength(205);
});

it("preserves contents while aligning the archive, archiving old rows and appending new jobs", async () => {
  const f = fixture();
  for (const row of f.tables[f.names[2]]) { while (row.length < 12) row.push(""); row.splice(12, 0, "", ""); }
  f.tables[f.names[2]][0][12] = "Resume Content"; f.tables[f.names[2]][0][13] = "CoverLetter Content";
  const old = f.tables[f.names[2]][4]; old[1] = "1/1/2020"; old[12] = "Saved resume"; old[13] = "Saved letter"; old[16] = "Done";
  await f.service.pull(f.p.id);
  const archived = f.tables["O'Neil - Links - old"].find(row => row[4] === old[4])!;
  expect(archived.slice(12,17).map(value => value ?? "")).toEqual(["Saved resume", "Saved letter", "", "", "Done"]);
  const app = applicationSchema.parse({ id: randomUUID(), profileId: f.p.id, date: "2026-10-24", title: "New job", company: "New", url: "https://example.com/new", createdAt: 1, updatedAt: 1 });
  await f.service.append(f.p.id, [app]);
  const inserted = f.tables[f.names[2]].find(row => row[4] === app.url)!;
  expect(inserted.slice(12,14)).toEqual(["", ""]);
  expect(inserted[16]).toBe(app.processingStatus);
});

it.each([1, 3])("uses the saved %s-month archive policy on full sync", async archiveMonths => {
  const f = fixture();
  f.db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('workspace:preferences',?)").run(JSON.stringify({ archiveMonths }));
  const adapter = new NativeCareerSheets(f.repo, { request: f.request } as any, { now: () => new Date("2026-11-30T12:00:00Z") });
  const summary = await adapter.pull(f.p.id);
  expect(summary.archiveCutoff).toBe(archiveMonths === 1 ? "2026-10-30" : "2026-08-30");
  expect(summary.archivedCount).toBe(archiveMonths === 1 ? 3 : 0);
});

it("rewrites configured Info rows while preserving unrelated rows and other columns",async()=>{
  const f=fixture();
  f.tables[f.names[3]][0][2]="Keep column C";
  const previous=f.repo.profile(f.p.id),hidden=f.repo.privateProfile(f.p.id);
  const p=profileSchema.parse({...previous,firstName:"First",fieldDefinitions:[{...defaultProfileFields.find(v=>v.key==="firstName")!,sync:true},defaultProfileFields.find(v=>v.key==="name")!,...defaultProfileFields.filter(v=>!["firstName","name"].includes(v.key)).map(v=>({...v,sync:false}))]});
  await f.service.syncConfiguredInfo(p.id,p,hidden,previous);
  const rows=f.tables[f.names[3]];
  expect(rows[0][2]).toBe("Keep column C");
  expect(rows[1].slice(0,2)).toEqual(["First name","First"]);
  expect(rows[2].slice(0,2)).toEqual(["Name:",p.name]);
  expect(rows.some(r=>r[0]==="Custom answer:"&&r[1]==="Keep me")).toBe(true);
  expect(rows.some(r=>r[0]==="Ethnicity:")).toBe(false);
  expect(rows.some(r=>r[0]==="Password:")).toBe(false);
  const writes=f.transport.calls.filter((c:any)=>c.method==="POST").length;
  await f.service.syncConfiguredInfo(p.id,p,hidden,previous);
  expect(f.transport.calls.filter((c:any)=>c.method==="POST").length).toBe(writes);
});
it("reads the actual four tabs, maps private Info fields and keeps red rows available for explicit cleanup", async () => {
  const f = fixture(),
    summary = await f.service.pull(f.p.id);
  expect(summary.titles.Links).toBe("O'Neil - Links");
  expect(summary.overview[3]).toEqual(["Fee", "$0.10"]);
  expect(summary.redCount).toBe(2);
  expect(f.service.applications(f.p.id)).toHaveLength(3);
  expect(f.service.applications(f.p.id).filter((a) => a.excluded)).toHaveLength(
    2,
  );
  expect(f.repo.privateProfile(f.p.id)).toMatchObject({
    ssn: "0059",
    dob: "01/02",
    applicationPassword: "test-only-password",
  });
  expect(JSON.stringify(f.service.summary(f.p.id))).not.toContain(
    "test-only-password",
  );
  const infoCache = f.db.connection
    .prepare("SELECT data FROM career_sheet_cache WHERE kind='values:A:B'")
    .all();
  expect(infoCache.length).toBeGreaterThan(0);
  expect(
    infoCache.every((row) => String(row.data).startsWith("encrypted:")),
  ).toBe(true);
  expect(JSON.stringify(infoCache)).not.toContain("test-only-password");
  expect(
    f.request.mock.calls.every(
      (call) => call[2] === undefined || call[2] === "GET",
    ),
  ).toBe(true);
});
it("updates only changed cells and leaves Overview, unknown fields and formatting alone", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const old = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.request.mockClear();
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, comment: "=literal text" }],
    undefined,
    [old],
  );
  const writes = f.request.mock.calls.filter((call) =>
    call[1].includes("/values:batchUpdate"),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0][3]).toEqual({
    valueInputOption: "RAW",
    data: [{ range: "'O''Neil - Links'!J4", values: [["=literal text"]] }],
  });
  expect(f.tables.Overview[3][1]).toBe("$0.10");
  expect(
    f.request.mock.calls.some(
      (call) =>
        call[1].includes(":batchUpdate") &&
        !call[1].includes("/values:batchUpdate"),
    ),
  ).toBe(false);
});
it("rejects conflicting external edits before writing the selected cells", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const old = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.transport.mutate("native-sheet", (tables: any) => {
    tables[f.names[2]][3][9] = "Changed in browser";
  });
  f.request.mockClear();
  await expect(
    f.service.updateApplications(
      f.p.id,
      [{ ...old, comment: "Changed in app" }],
      undefined,
      [old],
    ),
  ).rejects.toThrow("changed in Google Sheets");
  expect(f.request.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});
it("deletes only selected red application-link rows in descending order, preserving nonselected rows", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const selected = f.service.applications(f.p.id).map((a) => a.id);
  f.request.mockClear();
  expect(await f.service.remove(f.p.id, selected, true)).toBe(2);
  const writes = f.request.mock.calls.filter((call) =>
    call[1].endsWith(":batchUpdate"),
  );
  expect(
    writes[0][3].requests
      .filter((request: any) => request.deleteDimension)
      .map((request: any) => request.deleteDimension.range),
  ).toEqual([
    { sheetId: 2, dimension: "ROWS", startIndex: 4, endIndex: 5 },
    { sheetId: 2, dimension: "ROWS", startIndex: 2, endIndex: 3 },
  ]);
  expect(f.service.applications(f.p.id).map((a) => a.company)).toEqual(["Two"]);
  expect(f.tables[f.names[2]][1][1]).toBe("10/24/2026");
});
it("writes the common blacklist only in A and leaves profile-specific columns intact", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  f.request.mockClear();
  await f.service.writeCommon(f.p.id, ["New common", "Another common"]);
  const write = f.request.mock.calls.find((call) =>
    call[1].includes("/values:batchUpdate"),
  )!;
  expect(write[3].data[0].range).toBe("'O''Neil - Blacklist'!A3:A4");
  expect(f.tables[f.names[1]][2].slice(1)).toEqual([
    "Profile Co",
    "Temp Co",
    "",
    "Python",
  ]);
});
it("saves Info values in B without renaming labels or removing custom rows", async () => {
  const f = fixture(),
    expected = await f.service.readInfo(f.p.id),
    rows = expected.map((row) => [...row]);
  rows[3][1] = "updated@example.com";
  await f.service.writeInfo(f.p.id, rows, expected);
  const write = f.request.mock.calls.find((call) =>
    call[1].includes("/values:batchUpdate"),
  )!;
  expect(write[3].data).toEqual([
    { range: "'O''Neil - Info'!B4", values: [["updated@example.com"]] },
  ]);
  expect(f.tables[f.names[3]][9]).toEqual(["Custom answer:", "Keep me"]);
});
it("appends links through the native Sheets API, preserves existing duplicate links, and disables ambiguous create retries", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const apps = ["one", "new"].map((value) =>
    applicationSchema.parse({
      id: randomUUID(),
      profileId: f.p.id,
      date: "2026-10-24",
      title: "New engineer",
      company: "New company",
      url: "https://example.com/" + value,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  expect(await f.service.append(f.p.id, apps)).toBe(2);
  const inserted = f.request.mock.calls.find((call) =>
    call[3]?.requests?.some((r: any) => r.insertDimension),
  )!;
  expect(inserted[4]).toBe(false);
  expect(
    inserted[3].requests.find((r: any) => r.updateCells).updateCells.rows,
  ).toHaveLength(2);
  expect(
    inserted[3].requests.find((r: any) => r.updateCells).updateCells.rows[1]
      .values[4].userEnteredValue.stringValue,
  ).toBe("https://example.com/new");
});
it("rejects missing tabs instead of creating or replacing sheets", async () => {
  const f = fixture();
  f.request.mockResolvedValue({
    sheets: [{ properties: { title: "Links", sheetId: 0 } }],
  });
  await expect(f.service.pull(f.p.id)).rejects.toThrow(
    "missing Overview, Blacklist, Info",
  );
  expect(f.request.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});

it("edits a URL using the original row identity and distinguishes repeated links on different dates", async () => {
  const f = fixture();
  const row = [...f.tables[f.names[2]][3]];
  row[1] = "10/22/2026";
  f.tables[f.names[2]].push(row);
  await f.service.pull(f.p.id);
  const old = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Two" && a.date === "2026-10-22")!;
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, url: "https://example.com/updated", comment: "Only older row" }],
    undefined,
    [old],
  );
  expect(f.tables[f.names[2]][3][4]).toBe("https://example.com/two");
  expect(f.tables[f.names[2]][5][4]).toBe("https://example.com/updated");
  expect(f.tables[f.names[2]][5][9]).toBe("Only older row");
});
it("checks only edited blacklist cells while preserving common updates made during editing", async () => {
  const f = fixture(),
    expected = await f.service.readBlacklist(f.p.id),
    rows = expected.map((row) => [...row]);
  rows[2][2] = "Updated profile company";
  rows.push(["", "", "", "", "React"]);
  await f.service.writeCommon(f.p.id, ["Changed common"]);
  await f.service.writeBlacklist(f.p.id, rows, expected);
  expect(f.tables[f.names[1]][2][0]).toBe("Changed common");
  expect(f.tables[f.names[1]][2][2]).toBe("Updated profile company");
  expect(f.tables[f.names[1]][3][4]).toBe("React");
});
it("loads more than 10 MB in adaptive chunks and reuses persisted ranges after restarting the adapter", async () => {
  const f = fixture(),
    rows = f.tables[f.names[2]];
  for (let i = 0; i < 440; i++)
    rows.push([
      i + 4,
      "10/20/2026",
      "Engineer " + i,
      "Large Co " + i,
      "https://example.com/large/" + i,
      "Verified job description. ".repeat(1200),
      "Python",
      "",
      "Not Applied",
    ]);
  f.transport.failLargeAbove = 16;
  await f.service.pull(f.p.id);
  expect(f.service.applications(f.p.id)).toHaveLength(443);
  const bytes = f.db.connection
    .prepare("SELECT sum(length(data)) AS n FROM career_sheet_cache")
    .get()!.n;
  expect(Number(bytes)).toBeGreaterThan(10000000);
  f.request.mockClear();
  const restarted = new NativeCareerSheets(f.repo, {
    request: f.request,
  } as any);
  await restarted.pull(f.p.id);
  expect(restarted.applications(f.p.id)).toHaveLength(443);
  const reads = f.request.mock.calls.filter((call) =>
    call[1].includes("/values/"),
  );
  expect(reads.length).toBeGreaterThan(0);
  expect(
    reads.every((call) => decodeURIComponent(call[1]).includes("'Overview'!")),
  ).toBe(true);
}, 15000);
it("resumes completed chunks after an interrupted initial download without activating an incomplete snapshot", async () => {
  const f = fixture();
  for (let i = 0; i < 150; i++)
    f.tables[f.names[2]].push([
      i + 4,
      "10/20/2026",
      "Job " + i,
      "Company " + i,
      "https://example.com/resume/" + i,
      "Description",
    ]);
  f.transport.failAt = 4;
  await expect(f.service.pull(f.p.id)).rejects.toThrow("interrupted");
  expect(f.service.applications(f.p.id)).toHaveLength(0);
  const downloaded = f.request.mock.calls.filter(
    (call) =>
      call[1].includes("/values/") &&
      decodeURIComponent(call[1]).includes("!A1:O128"),
  ).length;
  expect(downloaded).toBe(1);
  f.transport.failAt = 0;
  f.request.mockClear();
  await new NativeCareerSheets(f.repo, { request: f.request } as any).pull(
    f.p.id,
  );
  expect(
    f.request.mock.calls.some(
      (call) =>
        call[1].includes("/values/") &&
        decodeURIComponent(call[1]).includes("!A1:O128"),
    ),
  ).toBe(false);
  expect(f.service.applications(f.p.id)).toHaveLength(153);
});
it("moves older rows and date separators atomically to Links - old, keeping the boundary date current and preserving red formatting and IDs", async () => {
  const f = fixture(),
    title = f.names[2],
    archive = "O'Neil - Links - old";
  const old = applicationSchema.parse({
    id: randomUUID(),
    profileId: f.p.id,
    date: "2026-07-23",
    title: "Old engineer",
    company: "Old Company",
    url: "https://example.com/old",
    createdAt: 1,
    updatedAt: 1,
  });
  f.repo.saveApplication(old);
  f.tables[title].push(
    ["", "7/23/2026"],
    [
      1,
      "7/23/2026",
      "Old engineer",
      "Old Company",
      old.url,
      "Keep description",
      "Python",
    ],
    [
      2,
      "7/24/2026",
      "Boundary engineer",
      "Boundary Company",
      "https://example.com/boundary",
      "Description",
    ],
  );
  f.transport.files["native-sheet"].red[title].add(7);
  const service = new NativeCareerSheets(
    f.repo,
    { request: f.request } as any,
    { now: () => new Date("2026-10-24T12:00:00Z") },
  );
  await service.pull(f.p.id);
  expect(f.tables[title].some((row) => row[4] === old.url)).toBe(false);
  expect(
    f.tables[title].some((row) => row[4] === "https://example.com/boundary"),
  ).toBe(true);
  expect(f.tables[archive].slice(1).map((row) => row[1])).toEqual([
    "7/23/2026",
    "7/23/2026",
  ]);
  expect(f.transport.files["native-sheet"].red[archive].has(3)).toBe(true);
  expect(
    service.applications(f.p.id).find((a) => a.id === old.id),
  ).toMatchObject({
    archived: true,
    sheetTab: archive,
    sheetRow: 3,
    excluded: true,
  });
  expect(service.summary(f.p.id)).toMatchObject({
    currentCount: 4,
    archivedCount: 1,
    archiveCutoff: "2026-07-24",
  });
  const move = f.request.mock.calls.find((call) =>
    call[3]?.requests?.some((r: any) => r.copyPaste),
  )!;
  expect(move[4]).toBe(false);
  expect(move[3].requests.map((r: any) => Object.keys(r)[0])).toEqual([
    "copyPaste",
    "deleteDimension",
  ]);
  f.request.mockClear();
  await service.pull(f.p.id);
  expect(
    f.request.mock.calls.some((call) =>
      call[3]?.requests?.some((r: any) => r.copyPaste),
    ),
  ).toBe(false);
});
it("creates the missing archive tab once with the existing Links header", async () => {
  const f = fixture(),
    archive = "O'Neil - Links - old";
  delete f.tables[archive];
  delete f.transport.files["native-sheet"].ids[archive];
  await f.service.pull(f.p.id);
  expect(f.tables[archive][0]).toEqual(visibleLogHeaders);
  expect(
    f.request.mock.calls.filter((call) =>
      call[3]?.requests?.some((r: any) => r.addSheet),
    ),
  ).toHaveLength(1);
});
it("edits an archived job in its own tab, synchronizes the cache, and preserves pasted duplicates across both tabs", async () => {
  const f = fixture(),
    archive = "O'Neil - Links - old";
  f.tables[archive].push([
    1,
    "6/1/2026",
    "Archived engineer",
    "Archived Co",
    "https://example.com/archived",
    "Archive description",
    "Python",
  ]);
  await f.service.pull(f.p.id);
  const old = f.service.applications(f.p.id).find((a) => a.archived)!;
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, comment: "Edited archived job" }],
    undefined,
    [old],
  );
  expect(f.tables[archive][1][9]).toBe("Edited archived job");
  const copy = applicationSchema.parse({ ...old, id: randomUUID() });
  expect(await f.service.append(f.p.id, [copy])).toBe(1);
  await f.service.pull(f.p.id);
  expect(
    f.service.applications(f.p.id).find((a) => a.id === old.id)!.comment,
  ).toBe("Edited archived job");
});
it("refreshes cached ranges after external edits and keeps cached data on refresh failure", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const old = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.transport.mutate("native-sheet", (tables: any) => {
    tables[f.names[2]][3][9] = "External edit";
  });
  await f.service.pull(f.p.id);
  expect(f.repo.application(f.p.id, old.id).comment).toBe("External edit");
  f.transport.mutate("native-sheet", () => {});
  f.transport.failAt = f.transport.valueCalls + 1;
  await expect(f.service.pull(f.p.id)).rejects.toThrow("interrupted");
  expect(f.service.applications(f.p.id)).toHaveLength(3);
  expect(f.repo.application(f.p.id, old.id).comment).toBe("External edit");
});
it("reconciles an ambiguous archive response without duplicating rows or deleting unrelated jobs", async () => {
  const f = fixture(),
    archive = "O'Neil - Links - old";
  f.tables[f.names[2]].push([
    1,
    "6/1/2026",
    "Old job",
    "Old Co",
    "https://example.com/ambiguous",
    "Description",
  ]);
  const real = f.transport.request;
  let lost = false;
  const request = vi.fn(async (...args: Parameters<typeof f.request>) => {
    const result = await real(...args);
    if (!lost && args[3]?.requests?.some((r: any) => r.copyPaste)) {
      lost = true;
      throw new Error("Fixture response lost after commit");
    }
    return result;
  });
  const service = new NativeCareerSheets(f.repo, { request } as any);
  await expect(service.pull(f.p.id)).rejects.toThrow("response lost");
  await service.pull(f.p.id);
  expect(
    f.tables[archive].filter(
      (row) => row[4] === "https://example.com/ambiguous",
    ),
  ).toHaveLength(1);
  expect(service.applications(f.p.id)).toHaveLength(4);
  expect(service.applications(f.p.id).filter((a) => a.archived)).toHaveLength(
    1,
  );
});
it("initializes an existing empty archive safely without changing populated tabs", async () => {
  const f = fixture(),
    archive = "O'Neil - Links - old";
  f.tables[archive].length = 0;
  await f.service.pull(f.p.id);
  expect(f.tables[archive]).toEqual([[...visibleLogHeaders]]);
  expect(f.service.applications(f.p.id)).toHaveLength(3);
});
it("imports Sheet status capitalization and whitespace variants without changing the original cells", async () => {
  const f = fixture();
  f.tables[f.names[2]][2][8] = "  site   maintenance ";
  f.tables[f.names[2]][3][8] = "already applied";
  f.tables[f.names[2]][3][14] = "done";
  await f.service.pull(f.p.id);
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "One")!.status,
  ).toBe("Site maintenance");
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "Two"),
  ).toMatchObject({ status: "Already Applied", processingStatus: "Done" });
  expect(f.tables[f.names[2]][2][8]).toBe("  site   maintenance ");
  expect(f.request.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});
it("preserves custom Apply Status values without rejecting or rewriting the sheet", async () => {
  const f = fixture();
  f.tables[f.names[2]][3][8] = "Waiting for recruiter review";
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  expect(app.status).toBe("Waiting for recruiter review");
  expect(f.tables[f.names[2]][3][8]).toBe("Waiting for recruiter review");
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, comment: "Keep custom status" }],
    undefined,
    [app],
  );
  await f.service.pull(f.p.id);
  expect(f.repo.application(f.p.id, app.id).status).toBe(
    "Waiting for recruiter review",
  );
  expect(f.tables[f.names[2]][3][8]).toBe("Waiting for recruiter review");
});
it("retains invalid application-link text as a flagged row instead of failing the whole sync", async () => {
  const f = fixture();
  f.tables[f.names[2]][3][4] = "not a URL";
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  expect(app).toMatchObject({
    url: "not a URL",
    validity: "Invalid",
    validityReason:
      "Application Link is not a valid HTTP or HTTPS URL (O'Neil - Links row 4).",
  });
  expect(f.service.applications(f.p.id)).toHaveLength(3);
  expect(f.tables[f.names[2]][3][4]).toBe("not a URL");
});
it("reads and edits Info and Blacklist without importing or archiving Links", async () => {
  const f = fixture();
  f.tables[f.names[2]][3][4] = "not a URL";
  f.tables[f.names[2]][2][1] = "6/1/2026";
  const info = await f.service.readInfo(f.p.id);
  expect(info[3][1]).toBe("example@example.com");
  await f.service.readBlacklist(f.p.id);
  info[3][1] = "edited@example.com";
  const expected = await f.service.readInfo(f.p.id);
  await f.service.writeInfo(f.p.id, info, expected);
  expect(f.repo.profile(f.p.id).email).toBe("edited@example.com");
  const reads = f.request.mock.calls.filter((call) =>
    call[1].includes("/values/"),
  );
  expect(
    reads.every((call) => !decodeURIComponent(call[1]).includes(f.names[2])),
  ).toBe(true);
  expect(
    f.request.mock.calls.some((call) =>
      call[3]?.requests?.some((r: any) => r.copyPaste),
    ),
  ).toBe(false);
  expect(f.service.summary(f.p.id)?.loading).toBeUndefined();
});
it("preserves profile and generated-document link labels as sheet data", async () => {
  const f = fixture();
  f.tables[f.names[3]].push(
    ["Linkedin Profile:", "linkedin.com/in/example"],
    ["Github Link:", "N/A"],
  );
  f.tables[f.names[2]][3][10] = "Resume pending";
  f.tables[f.names[2]][3][11] = "Not generated yet";
  await f.service.pull(f.p.id);
  expect(f.repo.profile(f.p.id)).toMatchObject({
    linkedin: "linkedin.com/in/example",
    github: "N/A",
  });
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "Two"),
  ).toMatchObject({
    resumeUrl: "Resume pending",
    coverUrl: "Not generated yet",
  });
});
it("keeps a stale Links cache invalid after an unrelated Info edit", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const oldRevision = f.service.summary(f.p.id)!.revision;
  f.transport.mutate("native-sheet", (tables: any) => {
    tables[f.names[2]][3][9] = "Changed externally";
  });
  const expected = await f.service.readInfo(f.p.id),
    rows = expected.map((row) => [...row]);
  rows[3][1] = "new@example.com";
  await f.service.writeInfo(f.p.id, rows, expected);
  expect(f.service.summary(f.p.id)!.revision).toBe(oldRevision);
  await f.service.pull(f.p.id);
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "Two")!.comment,
  ).toBe("Changed externally");
});

it("keeps HTTP links, duplicate sheet rows and jobs with missing metadata across repeated syncs", async () => {
  const f = fixture(),
    tab = f.names[2];
  f.tables[tab].push([
    4,
    "10/24/2026",
    "AI/ML Engineer IV",
    "Kentro",
    "http://careers.kentro.us/jobs/4358?lang=en-us",
    "Job description",
  ]);
  f.tables[tab].push([...f.tables[tab].at(-1)!]);
  f.tables[tab].push([
    6,
    "10/24/2026",
    "",
    "",
    "https://example.com/missing",
    "Description",
  ]);
  await f.service.pull(f.p.id);
  const apps = f.service.applications(f.p.id),
    kentro = apps.filter((a) => a.company === "Kentro");
  expect(kentro).toHaveLength(2);
  expect(kentro.every((a) => a.validity !== "Invalid")).toBe(true);
  expect(apps.find((a) => a.url.endsWith("/missing"))?.title).toBe(
    "Untitled job",
  );
  const ids = kentro.map((a) => a.id).sort();
  await f.service.pull(f.p.id, true);
  expect(
    f.service
      .applications(f.p.id)
      .filter((a) => a.company === "Kentro")
      .map((a) => a.id)
      .sort(),
  ).toEqual(ids);
});
it("opens cached Info and Blacklist without network requests", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  f.request.mockClear();
  expect(await f.service.readInfo(f.p.id)).toContainEqual([
    "Email:",
    "example@example.com",
  ]);
  expect(await f.service.readBlacklist(f.p.id)).toContainEqual([
    "Shared Co",
    "Profile Co",
    "Temp Co",
    "",
    "Python",
  ]);
  expect(f.request).not.toHaveBeenCalled();
});
it("writes both common blacklist columns without changing account restrictions or stacks", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  await f.service.writeCommon(f.p.id, ["Common New"], ["Temporary New"]);
  expect(f.tables[f.names[1]][2]).toEqual([
    "Common New",
    "Temporary New",
    "Temp Co",
    "",
    "Python",
  ]);
  const profile = f.repo.profile(f.p.id);
  expect(profile.blacklist.find((v) => v.company === "Temp Co")?.scope).toBe(
    "profile",
  );
  expect(
    profile.blacklist.find((v) => v.company === "Temporary New")?.scope,
  ).toBe("temporary");
});

it("imports actual hyperlink targets and safely edits rows whose application links display labels", async () => {
  const f = fixture(),
    tab = f.names[2],
    target = "http://careers.kentro.us/jobs/4358?lang=en-us";
  f.tables[tab][3][4] = "Apply here";
  f.request.mockImplementation(async (id, url, method, body, retry) => {
    const result = await f.transport.request(id, url, method, body, retry);
    if (new URL(url).searchParams.has("includeGridData")) {
      const range = new URL(url).searchParams.get("ranges") || "";
      if (range.includes(tab.replace(/'/g, "''")))
        for (const sheet of result.sheets || [])
          for (const block of sheet.data || []) {
            const at = 4 - (block.startRow || 0) - 1;
            if (block.rowData?.[at]?.values[4 - (block.startColumn || 0)])
              block.rowData[at].values[4 - (block.startColumn || 0)].hyperlink =
                target;
          }
    }
    return result;
  });
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  expect(app.url).toBe(target);
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, status: "Custom status" }],
    [8],
    [app],
  );
  expect(f.tables[tab][3][8]).toBe("Custom status");
  expect(f.tables[tab][3][4]).toBe("Apply here");
});

it("keeps the attached Omada row with a trailing newline in its title and permits subsequent edits", async () => {
  const f = fixture(),
    tab = f.names[2];
  f.tables[tab].push([
    42,
    "10/23/2026",
    "Senior Software Engineer, AI Transformation\n",
    "Omada Health",
    "https://job-boards.greenhouse.io/embed/job_app?for=omadahealth&token=7964775",
    "Omada Health Logo\nBack to jobs\nJob overview",
    "AI",
  ]);
  await f.service.pull(f.p.id);
  const row = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Omada Health")!;
  expect(row.title).toBe("Senior Software Engineer, AI Transformation");
  expect(row.sheetRow).toBe(6);
  await f.service.updateApplications(
    f.p.id,
    [{ ...row, comment: "Edited after import" }],
    [9],
    [row],
  );
  expect(f.tables[tab][5][9]).toBe("Edited after import");
});
it("refreshes Overview alone while retaining the cached links and other tab data", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const ids = f.service.applications(f.p.id).map((a) => a.id);
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables.Overview[3][1] = "$4.00";
    tables[f.names[3]][2][1] = "Changed remote name";
  });
  f.request.mockClear();
  await f.service.refreshTab(f.p.id, "Overview");
  const dataReads = f.request.mock.calls.filter((call) =>
    call[1].includes("/values/"),
  );
  expect(dataReads.length).toBeGreaterThan(0);
  expect(
    dataReads.every((call) =>
      decodeURIComponent(call[1]).includes("'Overview'!"),
    ),
  ).toBe(true);
  expect(f.service.summary(f.p.id)?.overview[3][1]).toBe("$4.00");
  expect(f.service.applications(f.p.id).map((a) => a.id)).toEqual(ids);
  expect(f.repo.profile(f.p.id).name).not.toBe("Changed remote name");
});
it("refreshes Links without reading Overview, Blacklist or Info values", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  f.request.mockClear();
  await f.service.refreshTab(f.p.id, "Links");
  const reads = f.request.mock.calls.filter((call) =>
    call[1].includes("/values/"),
  );
  expect(reads.every((call) => /Links/.test(decodeURIComponent(call[1])))).toBe(
    true,
  );
});
it("keeps a scoped Blacklist refresh cached at its own revision", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[1]][2][4] = "Vue";
  });
  f.request.mockClear();
  await f.service.refreshTab(f.p.id, "Blacklist");
  const reads = f.request.mock.calls.filter((call) =>
    call[1].includes("/values/"),
  );
  expect(
    reads.every((call) => /Blacklist/.test(decodeURIComponent(call[1]))),
  ).toBe(true);
  expect(f.repo.profile(f.p.id).allowedStacks).toEqual(["Vue"]);
  f.request.mockClear();
  expect((await f.service.readBlacklist(f.p.id))[2][4]).toBe("Vue");
  expect(f.request).not.toHaveBeenCalled();
});

it("can start from an empty cache by refreshing independent tabs without loading Links", async () => {
  const f = fixture();
  await f.service.refreshTab(f.p.id, "Overview");
  expect(f.service.applications(f.p.id)).toEqual([]);
  expect(
    f.request.mock.calls
      .filter((call) => call[1].includes("/values/"))
      .every((call) => decodeURIComponent(call[1]).includes("'Overview'!")),
  ).toBe(true);
  f.request.mockClear();
  await f.service.refreshTab(f.p.id, "Blacklist");
  expect(
    f.request.mock.calls
      .filter((call) => call[1].includes("/values/"))
      .every((call) => decodeURIComponent(call[1]).includes("Blacklist")),
  ).toBe(true);
  f.request.mockClear();
  await f.service.readBlacklist(f.p.id);
  expect(f.request).not.toHaveBeenCalled();
});

it("persists the first standalone Blacklist read without requiring a full sync, including after restart", async () => {
  const f = fixture();
  const first = await f.service.readBlacklist(f.p.id);
  expect(first[2][4]).toBe("Python");
  expect(f.service.summary(f.p.id)).toBeUndefined();
  f.request.mockClear();
  expect(await f.service.readBlacklist(f.p.id)).toEqual(first);
  const restarted = new NativeCareerSheets(f.repo, {
    request: f.request,
  } as any);
  expect(await restarted.readBlacklist(f.p.id)).toEqual(first);
  expect(f.request).not.toHaveBeenCalled();
});
it("reopens cached Blacklist offline and checks Google only on explicit refresh", async () => {
  const f = fixture();
  await f.service.readBlacklist(f.p.id);
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[1]][2][4] = "Vue";
  });
  f.request.mockClear();
  expect((await f.service.readBlacklist(f.p.id))[2][4]).toBe("Python");
  expect(f.request).not.toHaveBeenCalled();
  await f.service.refreshTab(f.p.id, "Blacklist");
  f.request.mockClear();
  expect((await f.service.readBlacklist(f.p.id))[2][4]).toBe("Vue");
  expect(f.request).not.toHaveBeenCalled();
  f.request.mockRejectedValue(new Error("Offline"));
  expect((await f.service.readBlacklist(f.p.id))[2][4]).toBe("Vue");
});
it("keeps a complete standalone editor snapshot even when Drive revision lookup is unavailable", async () => {
  const f = fixture();
  f.request.mockImplementation(async (id, url, method, body, retry) => {
    if (url.startsWith("https://www.googleapis.com/drive/"))
      throw new Error("Drive unavailable");
    return f.transport.request(id, url, method, body, retry);
  });
  await f.service.readBlacklist(f.p.id);
  await f.service.readInfo(f.p.id);
  f.request.mockClear();
  const restarted = new NativeCareerSheets(f.repo, {
    request: f.request,
  } as any);
  expect((await restarted.readBlacklist(f.p.id))[2][4]).toBe("Python");
  expect(await restarted.readInfo(f.p.id)).toContainEqual([
    "Email:",
    "example@example.com",
  ]);
  expect(f.request).not.toHaveBeenCalled();
  const info = f.db.connection
    .prepare("SELECT data FROM career_sheet_cache WHERE kind='editor:Info'")
    .get();
  expect(String(info!.data).startsWith("encrypted:")).toBe(true);
});
it("updates the local Blacklist snapshot after saving edits", async () => {
  const f = fixture(),
    expected = await f.service.readBlacklist(f.p.id),
    rows = expected.map((row) => [...row]);
  rows[2][2] = "New account restriction";
  rows[2][4] = "Vue";
  await f.service.writeBlacklist(f.p.id, rows, expected);
  f.request.mockClear();
  const restarted = new NativeCareerSheets(f.repo, {
    request: f.request,
  } as any);
  expect((await restarted.readBlacklist(f.p.id))[2]).toMatchObject({
    2: "New account restriction",
    4: "Vue",
  });
  expect(f.request).not.toHaveBeenCalled();
});

it("syncs full job data only for the selected date and keeps other dates cached", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const old = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[2]][2][5] = "Other date changed remotely";
    tables[f.names[2]][4][5] = "Selected date fresh description";
  });
  f.request.mockClear();
  expect(await f.service.syncDate(f.p.id, "2026-10-23")).toBe(1);
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "One")
      ?.description,
  ).toBe(old.description);
  const selected = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Three")!;
  expect(selected.description).toBe("Selected date fresh description");
  const full = f.request.mock.calls.filter(
    (call) =>
      call[1].includes("/values/") &&
      decodeURIComponent(call[1]).includes(":O"),
  );
  expect(full).toHaveLength(1);
  expect(decodeURIComponent(full[0][1])).toContain("!A5:O5");
  f.request.mockClear();
  await f.service.updateApplications(
    f.p.id,
    [{ ...selected, comment: "After date sync" }],
    [9],
    [selected],
  );
  expect(
    f.request.mock.calls
      .filter((call) => call[1].includes("/values/"))
      .every(
        (call) =>
          !decodeURIComponent(call[1]).includes("Info") &&
          !decodeURIComponent(call[1]).includes("Overview"),
      ),
  ).toBe(true);
});
it("inserts new links after existing jobs for that date and displays the physical sheet order", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const app = applicationSchema.parse({
    id: randomUUID(),
    profileId: f.p.id,
    date: "2026-10-24",
    title: "New job",
    company: "New company",
    url: "https://example.com/date-insert",
    description: "Description",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await f.service.append(f.p.id, [app]);
  expect(f.tables[f.names[2]][4][4]).toBe(app.url);
  expect(f.tables[f.names[2]][5][3]).toBe("Three");
  expect(
    f.service
      .applications(f.p.id)
      .filter((a) => a.date === app.date)
      .map((a) => a.company),
  ).toEqual(["One", "Two", "New company"]);
  expect(f.tables[f.names[2]][4][0]).toBe(3);
});

it("creates a date section in sheet order and sends older dates to the archive", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const make = (date: string) =>
    applicationSchema.parse({
      id: randomUUID(),
      profileId: f.p.id,
      date,
      title: "New date " + date,
      company: "Example",
      url: "https://example.com/" + date,
      description: "Description",
      createdAt: 1,
      updatedAt: 1,
    });
  await f.service.append(f.p.id, [make("2026-10-25"), make("2026-06-01")]);
  expect(f.tables[f.names[2]][1][2]).toBe("10/25/2026");
  expect(f.tables[f.names[2]][1][1]).toBe("");
  expect(f.tables[f.names[2]][2][4]).toBe("https://example.com/2026-10-25");
  expect(f.tables["O'Neil - Links - old"][2][4]).toBe(
    "https://example.com/2026-06-01",
  );
  expect(
    f.service.applications(f.p.id).find((a) => a.date === "2026-06-01")
      ?.archived,
  ).toBe(true);
});
it("uses bounded atomic insert batches for large job descriptions", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  f.request.mockClear();
  const jobs = Array.from({ length: 20 }, (_, i) =>
    applicationSchema.parse({
      id: randomUUID(),
      profileId: f.p.id,
      date: "2026-10-24",
      title: "Bulk " + i,
      company: "Example " + i,
      url: "https://example.com/bulk/" + i,
      description: "x".repeat(90000),
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  await f.service.append(f.p.id, jobs);
  const inserts = f.request.mock.calls.filter((call) =>
    call[3]?.requests?.some((v: any) => v.updateCells),
  );
  expect(inserts.length).toBeGreaterThan(1);
  expect(
    inserts.every(
      (call) => Buffer.byteLength(JSON.stringify(call[3])) < 1500000,
    ),
  ).toBe(true);
  expect(
    f.service.applications(f.p.id).filter((a) => a.url.includes("/bulk/")),
  ).toHaveLength(20);
});

it("preserves copied duplicates from older dates as new rows", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const existing = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Three")!;
  const copied = { ...existing, id: randomUUID(), date: "2026-10-24" };
  expect(await f.service.append(f.p.id, [copied])).toBe(1);
  expect(f.service.importDuplicates(f.p.id)).toEqual([]);
  expect(
    f.service.applications(f.p.id).filter((a) => a.url === existing.url),
  ).toHaveLength(2);
});
it("does not skip a link from stale local data when it was removed from the live sheet", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const existing = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Two")!;
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[2]].splice(3, 1);
  });
  expect(await f.service.append(f.p.id, [existing])).toBe(1);
  expect(f.service.importDuplicates(f.p.id)).toEqual([]);
});
it("removes red links using a lightweight index and only selected formatting, with no full resync", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const target = f.service
    .applications(f.p.id)
    .find((a) => a.company === "One")!;
  f.request.mockClear();
  expect(await f.service.remove(f.p.id, [target.id], true)).toBe(1);
  const reads = f.request.mock.calls.filter((call) =>
    call[1].includes("/values/"),
  );
  expect(reads).toHaveLength(2);
  expect(
    reads.every((call) => decodeURIComponent(call[1]).includes("!B1:E1000")),
  ).toBe(true);
  const grids = f.request.mock.calls.filter((call) =>
    call[1].includes("includeGridData"),
  );
  expect(grids).toHaveLength(1);
  expect(new URL(grids[0][1]).searchParams.getAll("ranges")).toEqual([
    "'O''Neil - Links'!A3:E3",
    "'O''Neil - Links'!K3:L3",
  ]);
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "Two")?.sheetRow,
  ).toBe(3);
});
it("matches selected rows after external insertions instead of deleting the old cached row number", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const target = f.service
    .applications(f.p.id)
    .find((a) => a.company === "One")!;
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[2]].splice(2, 0, [
      99,
      "10/24/2026",
      "Inserted job",
      "Inserted company",
      "https://example.com/inserted",
    ]);
  });
  f.transport.files["native-sheet"].red[f.names[2]] = new Set([4, 6]);
  expect(await f.service.remove(f.p.id, [target.id], true)).toBe(1);
  expect(f.tables[f.names[2]].some((row) => row[3] === "One")).toBe(false);
  expect(
    f.tables[f.names[2]].some((row) => row[3] === "Inserted company"),
  ).toBe(true);
});
it("deletes only the selected occurrence when identical source links are repeated", async () => {
  const f = fixture();
  f.tables[f.names[2]].push([...f.tables[f.names[2]][2]]);
  f.transport.files["native-sheet"].red[f.names[2]].add(6);
  await f.service.pull(f.p.id);
  const duplicates = f.service
    .applications(f.p.id)
    .filter((a) => a.company === "One");
  expect(duplicates).toHaveLength(2);
  expect(await f.service.remove(f.p.id, [duplicates[1].id], true)).toBe(1);
  expect(f.tables[f.names[2]][2][3]).toBe("One");
  expect(
    f.service.applications(f.p.id).filter((a) => a.company === "One"),
  ).toHaveLength(1);
});
it("always fetches Overview fresh and never persists its cells as cached ranges or snapshot values", async () => {
  const f = fixture();
  await f.service.readOverview(f.p.id);
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables.Overview[3][1] = "$9.99";
  });
  f.request.mockClear();
  const rows = await f.service.readOverview(f.p.id);
  expect(rows[3][1]).toBe("$9.99");
  expect(
    f.request.mock.calls.some((call) => call[1].includes("/values/")),
  ).toBe(true);
  expect(
    f.db.connection
      .prepare(
        "SELECT count(*) AS n FROM career_sheet_cache WHERE tab='Overview'",
      )
      .get()!.n,
  ).toBe(0);
  const raw = f.db.connection
    .prepare("SELECT data FROM career_settings WHERE key=?")
    .get("native-sheet:" + f.p.id);
  expect(raw).toBeUndefined();
  const restarted = new NativeCareerSheets(f.repo, {
    request: f.request,
  } as any);
  expect(restarted.summary(f.p.id)).toBeUndefined();
  expect((await restarted.readOverview(f.p.id))[3][1]).toBe("$9.99");
});

it("deletes selected unmarked jobs while retaining other red and unmarked rows", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const target = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Two")!;
  expect(target.excluded).toBe(false);
  expect(await f.service.remove(f.p.id, [target.id])).toBe(1);
  expect(f.tables[f.names[2]].some((row) => row[3] === "Two")).toBe(false);
  expect(f.tables[f.names[2]].some((row) => row[3] === "One")).toBe(true);
  expect(f.service.applications(f.p.id).some((a) => a.id === target.id)).toBe(
    false,
  );
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "One")?.excluded,
  ).toBe(true);
});

it("loads a first date without downloading other dates or profile editor tabs", async () => {
  const f = fixture();
  expect(await f.service.syncDate(f.p.id, "2026-10-24")).toBe(2);
  expect(f.service.applications(f.p.id).map((a) => a.company)).toEqual([
    "One",
    "Two",
  ]);
  const values = f.request.mock.calls
    .filter((call) => call[1].includes("/values/"))
    .map((call) => decodeURIComponent(call[1]));
  expect(values.some((url) => url.includes("!B1:B1000"))).toBe(true);
  expect(values.filter((url) => url.includes(":O"))).toHaveLength(1);
  expect(values.find((url) => url.includes(":O"))).toContain("!A2:O4");
  expect(values.some((url) => /Overview|Blacklist|Info/.test(url))).toBe(false);
});
it("reuses the date-column index across dates and restarts until the sheet changes", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const restarted = new NativeCareerSheets(f.repo, {
    request: f.request,
  } as any);
  f.request.mockClear();
  await restarted.syncDate(f.p.id, "2026-10-23");
  expect(
    f.request.mock.calls.some((call) =>
      decodeURIComponent(call[1]).includes("!B1:B"),
    ),
  ).toBe(false);
  expect(restarted.applications(f.p.id)).toHaveLength(3);
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[2]].splice(2, 0, [null, "10/24/2026"]);
  });
  f.request.mockClear();
  await restarted.syncDate(f.p.id, "2026-10-24");
  expect(
    f.request.mock.calls.some((call) =>
      decodeURIComponent(call[1]).includes("!B1:B"),
    ),
  ).toBe(true);
  expect(
    restarted.applications(f.p.id).find((a) => a.company === "One")?.sheetRow,
  ).toBe(4);
});

it("stops date indexing at trailing empty rows instead of reading unused grid capacity", async () => {
  const f = fixture();
  const original = f.request.getMockImplementation()!;
  f.request.mockImplementation(async (...args: any[]) => {
    const result = await (original as (...values: any[]) => Promise<any>)(
      ...args,
    );
    if (args[1].includes("?fields=sheets.properties")) {
      for (const sheet of result.sheets)
        sheet.properties.gridProperties.rowCount = 1000000;
    }
    return result;
  });
  await f.service.syncDate(f.p.id, "2026-10-24");
  const dates = f.request.mock.calls.filter((call) =>
    /!B\d+:B\d+/.test(decodeURIComponent(call[1])),
  );
  expect(dates).toHaveLength(2);
  expect(
    dates.every((call) => decodeURIComponent(call[1]).includes("!B1:B20000")),
  ).toBe(true);
});

it("adds a C-only date separator using the existing row's format and validation, with no post-write requests", async () => {
  const f = fixture();
  f.tables[f.names[2]][1] = ["", "", "10/24/2026"];
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = applicationSchema.parse({
    id: randomUUID(),
    profileId: f.p.id,
    title: "New date",
    company: "Example",
    url: "https://example.com/new-section",
    date: "2026-10-25",
    description: "Retain full description",
    createdAt: 1,
    updatedAt: 1,
  });
  f.request.mockClear();
  await f.service.append(f.p.id, [app]);
  const calls = f.request.mock.calls;
  const lastWrite = calls
    .map((call, i) =>
      call[3]?.requests?.some((r: any) => r.insertDimension) ? i : -1,
    )
    .filter((i) => i >= 0)
    .at(-1)!;
  expect(calls.slice(lastWrite + 1)).toEqual([]);
  expect(f.tables[f.names[2]][1]).toEqual(
    Array.from({ length: 15 }, (_, i) => (i === 2 ? "10/25/2026" : "")),
  );
  const copies = calls[lastWrite][3].requests
    .filter((r: any) => r.copyPaste)
    .map((r: any) => r.copyPaste);
  expect(copies).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        pasteType: "PASTE_FORMAT",
        source: expect.objectContaining({ startRowIndex: 3 }),
        destination: expect.objectContaining({
          startRowIndex: 1,
          endRowIndex: 2,
        }),
      }),
      expect.objectContaining({
        pasteType: "PASTE_DATA_VALIDATION",
        destination: expect.objectContaining({
          startRowIndex: 1,
          endRowIndex: 2,
        }),
      }),
    ]),
  );
  expect(
    f.service.applications(f.p.id).find((a) => a.id === app.id),
  ).toMatchObject({ sheetRow: 3, description: app.description });
  expect(
    f.service.applications(f.p.id, true).find((a) => a.id === app.id)
      ?.description,
  ).toBe("");
  expect(f.repo.application(f.p.id, app.id).description).toBe(app.description);
});
it("verifies selected deletion with a compact index after the sheet write", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const target = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Two")!;
  f.request.mockClear();
  expect(await f.service.remove(f.p.id, [target.id])).toBe(1);
  const calls = f.request.mock.calls;
  const lastWrite = calls
    .map((call, i) =>
      call[3]?.requests?.some((r: any) => r.deleteDimension) ? i : -1,
    )
    .filter((i) => i >= 0)
    .at(-1)!;
  expect(calls.slice(lastWrite + 1)).toHaveLength(1);
  expect(decodeURIComponent(calls[lastWrite + 1][1])).toContain("!B1:E1000");
  expect(f.service.applications(f.p.id).some((a) => a.id === target.id)).toBe(
    false,
  );
});

it("preserves cached descriptions when inserts and deletes relocate existing jobs", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const target = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Two")!;
  const inserted = applicationSchema.parse({
    id: randomUUID(),
    profileId: f.p.id,
    date: "2026-10-25",
    title: "New job",
    company: "New",
    url: "https://example.com/relocation",
    description: "New full text",
    createdAt: 1,
    updatedAt: 1,
  });
  await f.service.append(f.p.id, [inserted]);
  expect(f.repo.application(f.p.id, target.id)).toMatchObject({
    description: target.description,
    sheetRow: target.sheetRow + 2,
  });
  await f.service.remove(f.p.id, [inserted.id]);
  expect(f.repo.application(f.p.id, target.id)).toMatchObject({
    description: target.description,
    sheetRow: target.sheetRow + 1,
  });
});

it("represents red identity cells, rich text and theme colors without treating resume chips as red jobs", async () => {
  const f = fixture();
  f.request.mockImplementation(async (id, url, method, body, retry) => {
    const result = await f.transport.request(id, url, method, body, retry);
    if (url.includes("?fields=sheets.properties"))
      result.properties = {
        spreadsheetTheme: {
          themeColors: [
            {
              colorType: "ACCENT1",
              color: { rgbColor: { red: 0.55, green: 0.05, blue: 0.05 } },
            },
          ],
        },
      };
    if (url.includes("includeGridData")) {
      for (const sheet of result.sheets || [])
        for (const block of sheet.data || []) {
          for (const [offset, row] of (block.rowData || []).entries()) {
            const number = block.startRow + offset + 1;
            row.values = Array.from({ length: 12 }, () => ({
              effectiveFormat: {},
            }));
            if (number === 3)
              row.values[4] = {
                textFormatRuns: [{ format: { foregroundColor: { red: 1 } } }],
              };
            if (number === 4)
              row.values[3] = {
                effectiveFormat: {
                  backgroundColorStyle: { themeColor: "ACCENT1" },
                },
              };
            if (number === 5)
              row.values[6] = {
                effectiveFormat: { backgroundColor: { red: 1 } },
              };
          }
        }
    }
    return result;
  });
  await f.service.syncDate(f.p.id, "2026-10-24");
  expect(
    f.service
      .applications(f.p.id)
      .filter((a) => a.excluded)
      .map((a) => a.company),
  ).toEqual(["One", "Two"]);
  await f.service.syncDate(f.p.id, "2026-10-23");
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "Three")?.excluded,
  ).toBe(false);
});
it("detects pale red fills and dark red text but ignores blue and orange formatting", async () => {
  const f = fixture();
  const colors = [
    { red: 0.96, green: 0.8, blue: 0.8 },
    { red: 0.5, green: 0, blue: 0 },
    { red: 1, green: 0.7, blue: 0 },
  ];
  f.request.mockImplementation(async (id, url, method, body, retry) => {
    const result = await f.transport.request(id, url, method, body, retry);
    if (url.includes("includeGridData"))
      for (const sheet of result.sheets || [])
        for (const block of sheet.data || []) {
          for (const [offset, row] of (block.rowData || []).entries()) {
            const number = block.startRow + offset + 1;
            row.values = Array.from({ length: 12 }, () => ({
              effectiveFormat: {},
            }));
            if (number >= 3 && number <= 5)
              row.values[4] = {
                effectiveFormat: { backgroundColor: colors[number - 3] },
              };
          }
        }
    return result;
  });
  await f.service.syncDate(f.p.id, "2026-10-24");
  await f.service.syncDate(f.p.id, "2026-10-23");
  expect(
    f.service
      .applications(f.p.id)
      .filter((a) => a.excluded)
      .map((a) => a.company),
  ).toEqual(["One", "Two"]);
});

it("writes copied links with a blank status and preserves a blank status through date refresh", async () => {
  const f = fixture();
  const a = applicationSchema.parse({
    id: randomUUID(),
    profileId: f.p.id,
    date: "2026-10-24",
    title: "Blank status",
    company: "New",
    url: "https://example.com/blank-status",
    createdAt: 1,
    updatedAt: 1,
  });
  await f.service.append(f.p.id, [a]);
  expect(f.tables[f.names[2]].find((row) => row[4] === a.url)?.[8]).toBe("");
  await f.service.syncDate(f.p.id, a.date);
  expect(
    f.service.applications(f.p.id).find((row) => row.url === a.url)?.status,
  ).toBe("");
});

it("refreshes just the opened row's comment and exact salary text before editing", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const target = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Two")!;
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[2]][3][9] = "Call recruiter\nAsk about location";
    tables[f.names[2]][3][7] = "JD: $140k?$190k; expected $175k";
  });
  f.request.mockClear();
  const edited = await f.service.readApplication(f.p.id, target.id);
  expect(edited.comment).toBe("Call recruiter\nAsk about location");
  expect(edited.salaryText).toBe("JD: $140k?$190k; expected $175k");
  expect(f.request.mock.calls).toHaveLength(1);
  expect(decodeURIComponent(f.request.mock.calls[0][1])).toContain("!A4:O4");
  await f.service.updateApplications(
    f.p.id,
    [{ ...edited, comment: "Updated comment" }],
    [9],
    [edited],
  );
  expect(f.tables[f.names[2]][3][7]).toBe(edited.salaryText);
  expect(f.tables[f.names[2]][3][9]).toBe("Updated comment");
});

it("keeps copied red rows in the sheet and preserves their marker through refresh", async () => {
  const f = fixture();
  const copied = applicationSchema.parse({
    id: randomUUID(),
    profileId: f.p.id,
    date: "2026-10-24",
    title: "Copied red",
    company: "New",
    url: "https://example.com/copied-red",
    excluded: true,
    createdAt: 1,
    updatedAt: 1,
  });
  expect(await f.service.append(f.p.id, [copied])).toBe(1);
  expect(f.tables[f.names[2]].some((row) => row[4] === copied.url)).toBe(true);
  await f.service.syncDate(f.p.id, copied.date);
  expect(
    f.service.applications(f.p.id).find((row) => row.url === copied.url)
      ?.excluded,
  ).toBe(true);
});

it("saves a status after refresh when the Sheet uses different capitalization and whitespace", async () => {
  const f = fixture();
  f.tables[f.names[2]][3][8] = "  site   maintenance  ";
  await f.service.syncDate(f.p.id, "2026-10-24");
  const old = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  expect(old.status).toBe("Site maintenance");
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, status: "Applied" }],
    [8],
    [old],
  );
  expect(f.tables[f.names[2]][3][8]).toBe("Applied");
});
it("merges column-scoped updates so stale salary and document snapshots preserve each other's results", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const old = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, salaryText: "", salaryMin: 140000, salaryMax: 180000 }],
    [7],
  );
  await f.service.updateApplications(
    f.p.id,
    [
      {
        ...old,
        resumeUrl: "https://drive.google.com/resume",
        coverUrl: "https://drive.google.com/cover",
      },
    ],
    [10, 11],
  );
  const result = f.repo.application(f.p.id, old.id);
  expect(result.salaryMin).toBe(140000);
  expect(result.resumeUrl).toBe("https://drive.google.com/resume");
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, status: "Applied" }],
    [8],
    [old],
  );
  expect(f.repo.application(f.p.id, old.id)).toMatchObject({
    salaryMin: 140000,
    resumeUrl: "https://drive.google.com/resume",
    status: "Applied",
  });
});

it("does not confuse externally cleared and regenerated salary cells with status changes", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  let app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  f.transport.mutate("native-sheet", (tables: any) => {
    tables[f.names[2]][2][7] = "";
  });
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, salaryText: "", salaryMin: 155000, salaryMax: 175000 }],
    [7],
  );
  app = await f.service.readApplication(f.p.id, app.id);
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, status: "Site maintenance" }],
    [8],
  );
  expect(f.tables[f.names[2]][2][8]).toBe("Site maintenance");
  expect(f.tables[f.names[2]][2][7]).not.toBe("");
});

it("sorts tech stacks inside the selected date without moving separators, other dates, or row associations", async () => {
  const f = fixture(),
    title = f.names[2];
  f.tables[title][2][6] = "React";
  f.tables[title][2][16] = "One extra column";
  f.tables[title][3][6] = "Python";
  f.tables[title][3][16] = "Two extra column";
  const separator = [...f.tables[title][1]],
    otherDate = [...f.tables[title][4]];
  await f.service.sortByStack(f.p.id, "2026-10-24");
  expect(f.tables[title][1]).toEqual(separator);
  expect(f.tables[title][4]).toEqual(otherDate);
  expect(f.tables[title].slice(2, 4).map((row) => row[6])).toEqual([
    "Python",
    "React",
  ]);
  expect(f.tables[title].slice(2, 4).map(row => row[0])).toEqual([1, 2]);
  expect(f.tables[title][2][3]).toBe("Two");
  expect(f.tables[title][2][16]).toBe("Two extra column");
  const ordered = f.service
    .applications(f.p.id)
    .filter((a) => a.date === "2026-10-24");
  expect(ordered.map((a) => a.company)).toEqual(["Two", "One"]);
  expect(ordered.find((a) => a.company === "One")?.excluded).toBe(true);
  const sortRequest = f.request.mock.calls.find((call) =>
    call[3]?.requests?.some((r: any) => r.sortRange),
  )![3];
  expect(JSON.stringify(sortRequest)).not.toContain("HYPERLINK");
  const sort = sortRequest.requests[0].sortRange;
  expect(sort.range).toMatchObject({ startRowIndex: 2, endRowIndex: 4 });
  expect(sort.sortSpecs).toEqual([
    { dimensionIndex: 6, sortOrder: "ASCENDING" },
  ]);
  await f.service.sortByStack(f.p.id, "2026-10-24", "desc");
  const descending = f.request.mock.calls
    .filter((call) => call[3]?.requests?.some((r: any) => r.sortRange))
    .at(-1)![3].requests[0].sortRange;
  expect(descending.sortSpecs).toEqual([
    { dimensionIndex: 6, sortOrder: "DESCENDING" },
  ]);
  expect(f.tables[title].slice(2, 4).map((row) => row[6])).toEqual([
    "React",
    "Python",
  ]);
  expect(f.tables[title].slice(2, 4).map(row => row[0])).toEqual([1, 2]);
  expect(f.tables[title][1]).toEqual(separator);
  expect(f.tables[title][4]).toEqual(otherDate);
});

it("keeps copied duplicate identities bound to their own rows through the workflow refresh", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const original = f.service
    .applications(f.p.id)
    .find((a) => a.company === "One")!;
  const copy = {
    ...original,
    id: randomUUID(),
    sheetRow: 0,
    createdAt: original.createdAt + 1000,
  };
  await f.service.append(f.p.id, [copy]);
  const row = f.repo.application(f.p.id, copy.id).sheetRow;
  const oldRow = f.repo.application(f.p.id, original.id).sheetRow;
  await f.service.syncDate(f.p.id, "2026-10-24");
  expect(f.repo.application(f.p.id, copy.id).sheetRow).toBe(row);
  expect(f.repo.application(f.p.id, original.id).sheetRow).toBe(oldRow);
});

it("reuses existing blank rows in the chosen date without adding rows", async () => {
  const f = fixture(),
    title = f.names[2];
  f.tables[title].splice(4, 0, ...Array.from({ length: 20 }, () => []));
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = {
    ...f.service.applications(f.p.id).find((a) => a.company === "One")!,
    id: randomUUID(),
    url: "https://example.com/reuse",
  };
  f.request.mockClear();
  await f.service.append(f.p.id, [app]);
  expect(f.tables[title][4][4]).toBe(app.url);
  expect(f.tables[title][24][3]).toBe("Three");
  expect(
    f.request.mock.calls.some((call) =>
      call[3]?.requests?.some(
        (r: any) => r.insertDimension || r.appendDimension,
      ),
    ),
  ).toBe(false);
});
it("inserts only missing rows within a date section without ten spare rows", async () => {
  const f = fixture(),
    title = f.names[2];
  f.tables[title].splice(4, 0, [], []);
  await f.service.syncDate(f.p.id, "2026-10-24");
  const sample = f.service
    .applications(f.p.id)
    .find((a) => a.company === "One")!;
  const apps = Array.from({ length: 5 }, (_, i) => ({
    ...sample,
    id: randomUUID(),
    url: "https://example.com/padded-" + i,
  }));
  f.request.mockClear();
  await f.service.append(f.p.id, apps);
  const request = f.request.mock.calls
    .find((call) => call[3]?.requests?.some((r: any) => r.insertDimension))![3]
    .requests.find((r: any) => r.insertDimension).insertDimension;
  expect(request.range.endIndex - request.range.startIndex).toBe(3);
  expect(f.tables[title][9][3]).toBe("Three");
});
it("does not overwrite formulas or hidden-column content when looking for blank rows", async () => {
  const f = fixture(),
    title = f.names[2];
  const occupied: string[] = [];
  occupied[5] = '=IF(TRUE,"","")';
  occupied[16] = "Keep extra data";
  f.tables[title].splice(4, 0, occupied);
  await f.service.syncDate(f.p.id, "2026-10-24");
  const sample = f.service
    .applications(f.p.id)
    .find((a) => a.company === "One")!;
  await f.service.append(f.p.id, [
    { ...sample, id: randomUUID(), url: "https://example.com/formula-safe" },
  ]);
  expect(f.tables[title][5][5]).toBe('=IF(TRUE,"","")');
  expect(f.tables[title][5][16]).toBe("Keep extra data");
});
it("red deletion is shown optimistically and verified in Sheets before reporting success", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.request.mockImplementation(async (...args) => {
    if (args[3]?.requests?.some((r: any) => r.deleteDimension)) await gate;
    return f.transport.request(...args);
  });
  const pending = f.service.remove(f.p.id, [app.id], true);
  await vi.waitFor(() =>
    expect(f.service.applications(f.p.id).some((a) => a.id === app.id)).toBe(
      false,
    ),
  );
  expect(f.tables[f.names[2]].some((row) => row[4] === app.url)).toBe(true);
  release();
  expect(await pending).toBe(1);
  expect(f.tables[f.names[2]].some((row) => row[4] === app.url)).toBe(false);
});
it("restores the app view if Google Sheets does not apply a red row deletion", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  f.request.mockImplementation(async (...args) =>
    args[3]?.requests?.some((r: any) => r.deleteDimension)
      ? {}
      : f.transport.request(...args),
  );
  await expect(f.service.remove(f.p.id, [app.id], true)).rejects.toThrow(
    "did not confirm",
  );
  expect(f.service.applications(f.p.id).some((a) => a.id === app.id)).toBe(
    true,
  );
  expect(f.tables[f.names[2]].some((row) => row[4] === app.url)).toBe(true);
});
it("syncs only SSN last four and birthday month/day while preserving full private data", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const secret = {
    ...f.repo.privateProfile(f.p.id),
    ssn: "123450059",
    dob: "1990-09-11",
  };
  f.repo.saveProfile(f.repo.profile(f.p.id), secret);
  const expected = await f.service.readInfo(f.p.id),
    rows = expected.map((row) => [...row]);
  rows.find((row) => row[0] === "SSN:")![1] = secret.ssn;
  rows.find((row) => row[0] === "DOB:")![1] = secret.dob;
  await f.service.writeInfo(f.p.id, rows, expected);
  expect(f.tables[f.names[3]].find((row) => row[0] === "SSN:")![1]).toBe(
    "0059",
  );
  expect(f.tables[f.names[3]].find((row) => row[0] === "DOB:")![1]).toBe(
    "09/11",
  );
  expect(f.repo.privateProfile(f.p.id)).toMatchObject(secret);
});

function clearFixture(count = 75) {
  const f = fixture(),
    title = f.names[2];
  f.tables[title] = [
    [...visibleLogHeaders],
    ...[...Array(count)].map((_, i) => [
      i + 1,
      "10/24/2026",
      "Engineer " + i,
      "Company " + i,
      "https://example.com/clear-" + i,
      "Large job description. ".repeat(500),
      "Python",
      "JD: $150k - $180k",
      "Applied",
      "Keep comment",
      "https://drive.google.com/file/d/resume-" + i,
      "https://drive.google.com/file/d/cover-" + i,
      "10/24/2026",
      "Prior error",
      "Not Valid",
    ]),
    [
      1,
      "10/23/2026",
      "Other date",
      "Other",
      "https://example.com/other-date",
      "Keep other job",
      "React",
      "Keep salary",
      "Saved",
      "Keep comment",
      "Keep resume",
      "Keep cover",
    ],
  ];
  return f;
}
it("clears a full date with one narrow identity batch and one grouped values write", async () => {
  const f = clearFixture();
  await f.service.pull(f.p.id);
  const apps = f.service
    .applications(f.p.id)
    .filter((a) => a.date === "2026-10-24");
  const other = [...f.tables[f.names[2]].at(-1)!];
  f.request.mockClear();
  await f.service.clearGenerationResults(
    f.p.id,
    apps.map((a) => a.id),
    "all",
  );
  const calls = f.request.mock.calls;
  expect(calls.filter((c) => c[1].includes("/values:batchGet") && !headerRead(c[1]))).toHaveLength(
    1,
  );
  expect(
    calls.filter((c) => c[1].includes("/values:batchUpdate")),
  ).toHaveLength(1);
  expect(calls.length).toBeLessThanOrEqual(7);
  expect(calls.some((c) => c[1].includes("/values/"))).toBe(false);
  const writes = calls.find((c) => c[1].includes("/values:batchUpdate"))![3]
    .data;
  expect(writes).toHaveLength(2);
  expect(writes.map((w: any) => w.range)).toEqual([
    "'O''Neil - Links'!H2:H76",
    "'O''Neil - Links'!K2:O76",
  ]);
  expect(f.tables[f.names[2]].at(-1)).toEqual(other);
  for (const a of apps) {
    const local = f.repo.application(f.p.id, a.id);
    expect(local.processingStatus).toBe("Ready");
    expect(local.salaryMin).toBe(0);
    expect(local.resumeUrl).toBe("");
    expect(local.description).toBe(a.description);
    expect(local.status).toBe("Applied");
  }
});
for (const kind of ["salary", "documents"] as const)
  it(`clears only ${kind} for sparse selected jobs without touching adjacent jobs or the other result type`, async () => {
    const f = clearFixture(8);
    await f.service.pull(f.p.id);
    const apps = f.service
        .applications(f.p.id)
        .filter((a) => a.date === "2026-10-24"),
      chosen = [apps[0], apps[7]],
      middle = [...f.tables[f.names[2]][4]];
    f.request.mockClear();
    await f.service.clearGenerationResults(
      f.p.id,
      chosen.map((a) => a.id),
      kind,
    );
    expect(
      f.request.mock.calls.filter((c) => c[1].includes("/values:batchGet") && !headerRead(c[1])),
    ).toHaveLength(1);
    expect(
      f.request.mock.calls.filter((c) => c[1].includes("/values:batchUpdate")),
    ).toHaveLength(1);
    expect(f.tables[f.names[2]][4]).toEqual(middle);
    for (const app of chosen) {
      const row = f.tables[f.names[2]][app.sheetRow - 1],
        local = f.repo.application(f.p.id, app.id);
      expect(row[14]).toBe("Ready");
      expect(local.error).toBe("");
      if (kind === "salary") {
        expect(row[7]).toBe("");
        expect(row[10]).toBe(app.resumeUrl);
        expect(local.resumeUrl).toBe(app.resumeUrl);
      } else {
        expect(row[7]).toBe(app.salaryText);
        expect(row[10]).toBe("");
        expect(local.salaryMin).toBe(app.salaryMin);
      }
    }
  });
it("relocates moved selected rows using the identity index before clearing", async () => {
  const f = clearFixture(4);
  await f.service.pull(f.p.id);
  const app = f.service
    .applications(f.p.id)
    .find((a) => a.url.endsWith("clear-0"))!;
  f.transport.mutate("native-sheet", (tables: any) =>
    tables[f.names[2]].splice(1, 0, ["", "", "New separator"]),
  );
  await f.service.clearGenerationResults(f.p.id, [app.id], "all");
  expect(f.tables[f.names[2]][1][2]).toBe("New separator");
  expect(f.tables[f.names[2]][2][4]).toBe(app.url);
  expect(f.tables[f.names[2]][2][14]).toBe("Ready");
  expect(f.repo.application(f.p.id, app.id).sheetRow).toBe(3);
});
it("refuses an ambiguous moved duplicate without clearing unrelated results", async () => {
  const f = clearFixture(4);
  await f.service.pull(f.p.id);
  const app = f.service
    .applications(f.p.id)
    .find((a) => a.url.endsWith("clear-0"))!;
  f.transport.mutate("native-sheet", (tables: any) => {
    const rows = tables[f.names[2]];
    rows.push([...rows[1]]);
    rows.splice(1, 0, ["", "", "Moved separator"]);
  });
  f.request.mockClear();
  await expect(
    f.service.clearGenerationResults(f.p.id, [app.id], "all"),
  ).rejects.toThrow("duplicate rows changed");
  expect(
    f.request.mock.calls.some((c) => c[1].includes("/values:batchUpdate")),
  ).toBe(false);
  expect(f.repo.application(f.p.id, app.id).processingStatus).toBe("Not Valid");
});
it("does not clear local results if the bulk Sheets write fails", async () => {
  const f = clearFixture(2);
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id)[0];
  f.request.mockImplementation(async (...args) => {
    if (args[1].includes("/values:batchUpdate")) throw new Error("HTTP 403");
    return f.transport.request(...args);
  });
  await expect(
    f.service.clearGenerationResults(f.p.id, [app.id], "all"),
  ).rejects.toThrow("403");
  expect(f.repo.application(f.p.id, app.id).resumeUrl).toBe(app.resumeUrl);
  expect(f.repo.application(f.p.id, app.id).processingStatus).toBe(
    app.processingStatus,
  );
});
it("writes Apply Status using only row identity and the changed cell even when the Drive revision changed", async () => {
  const f = clearFixture(75);
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id)[0];
  f.transport.mutate("native-sheet", (tables: any) => {
    tables[f.names[2]][app.sheetRow - 1][7] = "External salary update";
  });
  f.request.mockClear();
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, status: "Applied" }],
    [8],
  );
  const calls = f.request.mock.calls;
  expect(calls.length).toBeLessThanOrEqual(6);
  const ranges = calls.filter((c) => c[1].includes("/values/"));
  expect(ranges).toHaveLength(1);
  expect(decodeURIComponent(ranges[0][1])).toContain(
    "!B" + app.sheetRow + ":E" + app.sheetRow,
  );
  expect(f.tables[f.names[2]][app.sheetRow - 1][7]).toBe(
    "External salary update",
  );
  const changes = calls.find((c) => c[1].includes("/values:batchUpdate"))![3]
    .data;
  expect(changes).toEqual([
    { range: "'O''Neil - Links'!I" + app.sheetRow, values: [["Applied"]] },
  ]);
});

it("splits oversized identity batches but still clears in one grouped write", async () => {
  const f = clearFixture(12);
  await f.service.pull(f.p.id);
  const apps = f.service
    .applications(f.p.id)
    .filter((a) => a.date === "2026-10-24");
  f.request.mockImplementation(async (...args) => {
    if (args[1].includes("/values:batchGet") && !headerRead(args[1])) {
      const ranges = new URL(args[1]).searchParams.getAll("ranges");
      if (
        ranges.some((range) => {
          const match = /!B(\d+):E(\d+)/.exec(range)!;
          return +match[2] - +match[1] > 3;
        })
      )
        throw new Error("API response exceeds 2 MB.");
    }
    return f.transport.request(...args);
  });
  f.request.mockClear();
  await f.service.clearGenerationResults(
    f.p.id,
    apps.map((a) => a.id),
    "all",
  );
  expect(
    f.request.mock.calls.filter((c) => c[1].includes("/values:batchGet") && !headerRead(c[1]))
      .length,
  ).toBeGreaterThan(1);
  expect(
    f.request.mock.calls.filter((c) => c[1].includes("/values:batchUpdate")),
  ).toHaveLength(1);
  expect(
    apps.every(
      (app) => f.repo.application(f.p.id, app.id).processingStatus === "Ready",
    ),
  ).toBe(true);
});

it("does not rewrite the large date index for a status edit outside its cached columns", () => {
  const f = fixture(),
    cache = new CareerSheetCache(f.repo);
  cache.put(
    f.p.id,
    "native-sheet",
    f.names[2],
    "values:B:B",
    1,
    20000,
    "revision",
    Array.from({ length: 20000 }, () => ["10/24/2026"]),
  );
  const before = f.db.connection
    .prepare("SELECT total_changes() AS count")
    .get()!.count;
  cache.patch(f.p.id, "native-sheet", f.names[2], 3, 8, [["Applied"]]);
  expect(
    f.db.connection.prepare("SELECT total_changes() AS count").get()!.count,
  ).toBe(before);
});

it("resolves many hyperlinks with one cache decode per chunk and keeps all descriptions", () => {
  const f = fixture(),
    cache = new CareerSheetCache(f.repo);
  const rows = Array.from({ length: 256 }, (_, i) => [
    String(i),
    "10/24/2026",
    "Engineer",
    "Company",
    "Apply",
    "Long job description ".repeat(600),
    "Python",
    "",
    "",
    "",
    "Resume",
    "Cover",
  ]);
  for (let at = 0; at < rows.length; at += 128)
    cache.put(
      f.p.id,
      "native-sheet",
      f.names[2],
      "values:A:O",
      at + 1,
      at + 128,
      "v1",
      rows.slice(at, at + 128),
    );
  const decode = vi.spyOn(cache as any, "decode");
  const links = new Map(
    rows.map((_, i) => [
      i + 1,
      new Map([
        [4, `https://example.com/job/${i}`],
        [10, `https://example.com/resume/${i}`],
        [11, `https://example.com/cover/${i}`],
      ]),
    ]),
  );
  cache.patchLinks(f.p.id, "native-sheet", f.names[2], links);
  expect(decode).toHaveBeenCalledTimes(2);
  const result = cache.values(
    f.p.id,
    "native-sheet",
    f.names[2],
    "values:A:O",
    "v1",
  )!;
  expect(result).toHaveLength(256);
  for (let i = 0; i < result.length; i++) {
    expect(result[i][4]).toBe(`https://example.com/job/${i}`);
    expect(result[i][10]).toBe(`https://example.com/resume/${i}`);
    expect(result[i][11]).toBe(`https://example.com/cover/${i}`);
    expect(result[i][5]).toBe(rows[i][5]);
  }
});

it("imports a full sheet without rereading each cached chunk for each row", async () => {
  const f = fixture();
  const row = vi.spyOn(CareerSheetCache.prototype, "row");
  const patch = vi.spyOn(CareerSheetCache.prototype, "patch");
  try {
    await f.service.pull(f.p.id);
    expect(row).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
    expect(f.service.applications(f.p.id)).toHaveLength(3);
  } finally {
    row.mockRestore();
    patch.mockRestore();
  }
});

it("cold-syncs 75 hyperlink-label jobs with seven requests including column detection by reusing bulk hyperlink metadata", async () => {
  const f = clearFixture(75);
  f.request.mockImplementation(async (...args) => {
    const result = await f.transport.request(...args),
      url = new URL(args[1]);
    if (url.searchParams.has("includeGridData")) {
      const range = decodeURIComponent(url.searchParams.get("ranges")!),
        match = /^'((?:[^']|'')+)'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range)!;
      const title = match[1].replace(/''/g, "'"),
        start = +match[3] - 1;
      for (const block of result.sheets[0].data)
        for (const [offset, row] of block.rowData.entries())
          for (const column of [4, 10, 11]) {
            const target = f.tables[title][block.startRow + offset]?.[column],
              relative = column - block.startColumn;
            if (
              relative >= 0 &&
              relative < row.values.length &&
              typeof target === "string" &&
              target.startsWith("https://")
            )
              row.values[relative].hyperlink = target;
          }
    } else if (decodeURIComponent(args[1]).match(/!A\d+:O\d+/)) {
      for (const row of result.values || [])
        for (const column of [4, 10, 11])
          if (String(row[column] || "").startsWith("https://"))
            row[column] =
              column === 4
                ? "Apply now"
                : column === 10
                  ? "Resume"
                  : "Cover letter";
    }
    return result;
  });
  const count = await f.service.syncDate(f.p.id, "2026-10-24");
  expect(count).toBe(75);
  expect(f.request.mock.calls).toHaveLength(7);
  expect(
    f.request.mock.calls.some((call) =>
      decodeURIComponent(call[1]).match(/!E\d+:L\d+/),
    ),
  ).toBe(false);
  const apps = f.service.applications(f.p.id);
  expect(
    apps.every(
      (app) =>
        app.url.startsWith("https://example.com/clear-") &&
        app.resumeUrl.startsWith("https://drive.google.com/") &&
        app.coverUrl.startsWith("https://drive.google.com/"),
    ),
  ).toBe(true);
});
it("starts current and archive date-index reads concurrently on a first sync", async () => {
  const f = fixture();
  let started = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  f.request.mockImplementation(async (...args) => {
    if (decodeURIComponent(args[1]).match(/!B1:B1000/)) {
      started++;
      if (started === 2) release();
      await gate;
    }
    return f.transport.request(...args);
  });
  await f.service.syncDate(f.p.id, "2026-10-24");
  expect(started).toBe(2);
});

it("traces date sync cache decisions, ranges and local processing stages", async () => {
  const f = fixture();
  const messages: string[] = [];
  const service = new NativeCareerSheets(
    f.repo,
    { request: f.request } as any,
    { debug: (message) => messages.push(message) },
  );
  await service.syncDate(f.p.id, "2026-10-24");
  const first = messages.join("\n");
  expect(first).toContain("DATE SYNC START 2026-10-24");
  expect(first).toContain("date-index cache MISS");
  expect(first).toContain("matching job rows");
  expect(first).toContain("loading date chunk A");
  expect(first).toContain("import/bind complete");
  expect(first).toContain("local job writes complete");
  expect(first).toContain("DATE SYNC COMPLETE");
  messages.length = 0;
  await service.syncDate(f.p.id, "2026-10-24");
  expect(messages.join("\n")).toContain("date-index cache HIT");
});

it("relocates a moved row for a status edit without downloading descriptions, formatting or other tabs", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.transport.mutate("native-sheet", (tables: any) =>
    tables[f.names[2]].splice(1, 0, ["", "", "Inserted separator"]),
  );
  f.request.mockClear();
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, status: "Applied" }],
    [8],
  );
  expect(f.tables[f.names[2]][app.sheetRow][8]).toBe("Applied");
  expect(f.repo.application(f.p.id, app.id).sheetRow).toBe(app.sheetRow + 1);
  const reads = f.request.mock.calls.filter((c) => c[1].includes("/values/"));
  expect(
    reads.some((c) => decodeURIComponent(c[1]).includes("!B1:E1000")),
  ).toBe(true);
  expect(reads.every((c) => decodeURIComponent(c[1]).match(/!B\d+:E\d+/))).toBe(
    true,
  );
  expect(
    f.request.mock.calls
      .filter((c) => c[1].includes("includeGridData"))
      .every(
        (c) =>
          !(new URL(c[1]).searchParams.get("fields") || "").includes(
            "effectiveFormat",
          ),
      ),
  ).toBe(true);
  const writes = f.request.mock.calls.filter((c) =>
    c[1].includes("/values:batchUpdate"),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0][3].data).toEqual([
    {
      range: "'O''Neil - Links'!I" + (app.sheetRow + 1),
      values: [["Applied"]],
    },
  ]);
});

it("rejects ambiguous moved duplicates without a full resync or cell write", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.transport.mutate("native-sheet", (tables: any) => {
    const rows = tables[f.names[2]];
    rows.push([...rows[app.sheetRow - 1]]);
    rows.splice(1, 0, ["", "", "Inserted separator"]);
  });
  f.request.mockClear();
  await expect(
    f.service.updateApplications(f.p.id, [{ ...app, status: "Applied" }], [8]),
  ).rejects.toThrow("ambiguous duplicate");
  expect(
    f.request.mock.calls.some((c) => c[1].includes("/values:batchUpdate")),
  ).toBe(false);
  expect(
    f.request.mock.calls
      .filter((c) => c[1].includes("/values/"))
      .every((c) => decodeURIComponent(c[1]).match(/!B\d+:E\d+/)),
  ).toBe(true);
});

it("refuses a changed job identity without overwriting it or downloading the workbook", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.transport.mutate(
    "native-sheet",
    (tables: any) =>
      (tables[f.names[2]][app.sheetRow - 1][4] =
        "https://example.com/replaced-job"),
  );
  f.request.mockClear();
  await expect(
    f.service.updateApplications(f.p.id, [{ ...app, status: "Applied" }], [8]),
  ).rejects.toThrow("Refresh this date");
  expect(
    f.request.mock.calls.some((c) => c[1].includes("/values:batchUpdate")),
  ).toBe(false);
  expect(
    f.request.mock.calls
      .filter((c) => c[1].includes("/values/"))
      .every((c) => decodeURIComponent(c[1]).match(/!B\d+:E\d+/)),
  ).toBe(true);
});

it("searches on Sheets across current and archived dates and downloads only matching rows", async () => {
  const f = fixture();
  f.tables[f.names[2]][2][2] = "Needle engineer";
  f.tables["O'Neil - Links - old"].push([
    1,
    "1/5/2026",
    "Needle architect",
    "Archived Co",
    "https://example.com/archived",
    "Archive description",
    "Python",
  ]);
  const result = await f.service.searchJobs(f.p.id, "needle");
  expect(result.applications.map((a) => a.date)).toEqual([
    "2026-10-24",
    "2026-01-05",
  ]);
  expect(result.applications.every((a) => !a.description)).toBe(true);
  const archived = result.applications.find((a) => a.archived)!;
  expect(f.repo.application(f.p.id, archived.id).description).toBe(
    "Archive description",
  );
  expect(result.hasMore).toBe(false);
  expect(f.service.applications(f.p.id)).toHaveLength(2);
  expect(
    Object.keys(f.tables).some((title) =>
      title.startsWith("_Workfolio_Search_"),
    ),
  ).toBe(false);
  const create = f.request.mock.calls.find((c) =>
    c[3]?.requests?.some((r: any) => r.addSheet),
  )!;
  expect(create[3].requests[0].addSheet.properties.hidden).toBe(true);
  const reads = f.request.mock.calls.filter(
    (c) => c[1].includes("/values/") && !c[1].includes("_Workfolio_Search_"),
  );
  expect(reads).toHaveLength(2);
  expect(
    reads.every((c) => decodeURIComponent(c[1]).match(/!(A3:O3|A2:O2)/)),
  ).toBe(true);
  expect(
    f.request.mock.calls.some((c) =>
      decodeURIComponent(c[1]).match(/'(Overview|.*Blacklist|.*Info)'!/),
    ),
  ).toBe(false);
  f.request.mockClear();
  const repeated = await f.service.searchJobs(f.p.id, "needle");
  expect(repeated.applications.map((a) => a.id)).toEqual(
    result.applications.map((a) => a.id),
  );
  await f.service.updateApplications(
    f.p.id,
    [{ ...archived, status: "Applied" }],
    [8],
  );
  expect(f.tables["O'Neil - Links - old"][1][8]).toBe("Applied");
});

it("paginates searches without loading all matches or issuing one request per sparse job", async () => {
  const f = clearFixture(160);
  f.tables[f.names[2]].forEach((row, i) => {
    if (i && i <= 160) row[2] = i % 2 ? "Needle engineer" : "Other job";
  });
  const first = await f.service.searchJobs(f.p.id, "needle");
  expect(first.applications).toHaveLength(75);
  expect(first.hasMore).toBe(true);
  expect(f.request.mock.calls.length).toBeLessThan(25);
  expect(f.service.applications(f.p.id)).toHaveLength(75);
  const second = await f.service.searchJobs(f.p.id, "needle", first.nextOffset);
  expect(second.applications).toHaveLength(5);
  expect(second.hasMore).toBe(false);
  expect(
    new Set([...first.applications, ...second.applications].map((a) => a.id))
      .size,
  ).toBe(80);
});

it("keeps search input literal, returns no match without job downloads and cleans up on errors", async () => {
  const f = fixture();
  const result = await f.service.searchJobs(
    f.p.id,
    '=IMPORTXML("https://example.com", "*")',
  );
  expect(result.applications).toEqual([]);
  const create = f.request.mock.calls.find((c) =>
    c[3]?.requests?.some((r: any) => r.addSheet),
  )!;
  expect(
    create[3].requests[1].updateCells.rows[0].values[3].userEnteredValue,
  ).toEqual({ stringValue: '=importxml("https://example.com",' });
  expect(
    create[3].requests[1].updateCells.rows[1].values[0].userEnteredValue
      .formulaValue,
  ).not.toContain("IMPORTXML");
  expect(
    f.request.mock.calls.filter(
      (c) => c[1].includes("/values/") && !c[1].includes("_Workfolio_Search_"),
    ),
  ).toHaveLength(0);
  f.request.mockImplementation(async (...args) => {
    if (args[1].includes("/values/") && args[1].includes("_Workfolio_Search_"))
      throw new Error("Search read failed");
    return f.transport.request(...args);
  });
  await expect(f.service.searchJobs(f.p.id, "needle")).rejects.toThrow(
    "Search read failed",
  );
  expect(
    Object.keys(f.tables).some((title) =>
      title.startsWith("_Workfolio_Search_"),
    ),
  ).toBe(false);
});

it("uses actual hyperlink destinations consistently for generation writes, readback, clear and removal", async () => {
  const f = fixture(),
    tab = f.names[2],
    display = "https://example.com/displayed-url",
    target = "https://example.com/actual-destination";
  f.tables[tab][3][4] = display;
  f.request.mockImplementation(async (...args) => {
    const result = await f.transport.request(...args);
    if (new URL(args[1]).searchParams.has("includeGridData")) {
      const sourceRow =
        f.tables[tab].findIndex((row) => row[4] === display) + 1;
      for (const sheet of result.sheets || [])
        if (sheet.properties?.title === tab)
          for (const block of sheet.data || []) {
            const cell =
              block.rowData?.[sourceRow - 1 - (block.startRow || 0)]?.values?.[
                4 - (block.startColumn || 0)
              ];
            if (cell) cell.hyperlink = target;
          }
    }
    return result;
  });
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  expect(app.url).toBe(target);
  f.request.mockClear();
  expect((await f.service.readApplication(f.p.id, app.id)).url).toBe(target);
  expect(
    f.request.mock.calls.some((c) =>
      decodeURIComponent(c[1]).includes("!B1:B"),
    ),
  ).toBe(false);
  await f.service.updateApplications(
    f.p.id,
    [
      {
        ...app,
        salaryMin: 150000,
        salaryMax: 170000,
        salarySource: "Job description",
      },
    ],
    [7],
  );
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, resumeUrl: "https://drive.google.com/file/d/resume" }],
    [10],
  );
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, processingStatus: "Done", lastRunAt: Date.now(), error: "" }],
    [12, 13, 14],
  );
  expect(f.repo.application(f.p.id, app.id)).toMatchObject({
    url: target,
    salaryMin: 150000,
    resumeUrl: "https://drive.google.com/file/d/resume",
    processingStatus: "Done",
  });
  expect(f.tables[tab][3][4]).toBe(display);
  await f.service.clearGenerationResults(f.p.id, [app.id], "salary");
  expect(f.repo.application(f.p.id, app.id).salaryMin).toBe(0);
  await f.service.remove(f.p.id, [app.id]);
  expect(f.tables[tab].some((row) => row[4] === display)).toBe(false);
});

it("keeps shared A/B blacklists app-owned across all Sheet reads and profile refreshes", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  expect(f.repo.globalBlacklist()).toEqual([]);
  expect(
    f.repo.profile(f.p.id).blacklist.some((b) => b.company === "Profile Co"),
  ).toBe(false);
  f.repo.setGlobalBlacklist(["App common"]);
  f.repo.setCommonTemporaryBlacklist(["App temporary"]);
  f.transport.mutate("native-sheet", (tables: any) => {
    tables[f.names[1]][2] = [
      "Sheet common",
      "Sheet temporary",
      "Profile-only change",
      "",
      "React",
    ];
  });
  await f.service.refreshTab(f.p.id, "Blacklist");
  expect(f.repo.globalBlacklist()).toEqual(["App common"]);
  expect(f.repo.commonTemporaryBlacklist()).toEqual(["App temporary"]);
  expect(f.repo.profile(f.p.id).blacklist).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ company: "App temporary", scope: "temporary" }),
      expect.objectContaining({
        company: "Profile-only change",
        scope: "profile",
      }),
    ]),
  );
  expect(f.repo.profile(f.p.id).allowedStacks).toEqual(["React"]);
  f.repo.setGlobalBlacklist([]);
  f.repo.setCommonTemporaryBlacklist([]);
  await f.service.pull(f.p.id, true);
  expect(f.repo.globalBlacklist()).toEqual([]);
  expect(
    f.repo.profile(f.p.id).blacklist.some((b) => b.scope === "temporary"),
  ).toBe(false);
});

it("retains shared edits locally when exporting to a Sheet fails", async () => {
  const f = fixture();
  f.request.mockImplementation(async (...args) => {
    if (args[1].includes("/values:batchUpdate"))
      throw new Error("Export failed");
    return f.transport.request(...args);
  });
  await expect(
    f.service.writeCommon(f.p.id, ["Local shared"], ["Local temporary"]),
  ).rejects.toThrow("Export failed");
  expect(f.repo.globalBlacklist()).toEqual(["Local shared"]);
  expect(f.repo.commonTemporaryBlacklist()).toEqual(["Local temporary"]);
  expect(f.tables[f.names[1]][2][0]).toBe("Shared Co");
});

it("batch-syncs only generation columns and verifies them without per-job or full-date reads", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const apps = f.service.applications(f.p.id);
  const salaries = apps.map((a) => ({
    ...a,
    salaryMin: 120000,
    salaryMax: 160000,
    salarySource: "AI estimate" as const,
  }));
  f.request.mockClear();
  await f.service.updateApplications(f.p.id, salaries, [7], undefined, true);
  const calls = f.request.mock.calls;
  const reads = calls.filter((c) =>
    new URL(c[1]).pathname.includes("values:batchGet") && !headerRead(c[1]),
  );
  expect(reads).toHaveLength(2);
  const identityRanges = new URL(reads[0][1]).searchParams.getAll("ranges");
  expect(identityRanges).toHaveLength(apps.length);
  expect(identityRanges.every((range) => /!B\d+:E\d+$/.test(range))).toBe(true);
  expect(
    new URL(reads[1][1]).searchParams
      .getAll("ranges")
      .every((range) => /!H\d+$/.test(range)),
  ).toBe(true);
  expect(calls.some((c) => new URL(c[1]).pathname.includes("/values/"))).toBe(
    false,
  );
  expect(
    f.service
      .applications(f.p.id)
      .every((a) => a.salaryMin === 120000 && a.salaryMax === 160000),
  ).toBe(true);
  expect(f.tables[f.names[2]][2][8]).toBe("Applied");
});

it("reuses a cached date after checking the remote revision and refreshes changed dates", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  f.request.mockClear();
  expect(await f.service.syncDate(f.p.id, "2026-10-24", true)).toBe(2);
  expect(f.request).toHaveBeenCalledTimes(1);
  expect(f.request.mock.calls[0][1]).toContain("googleapis.com/drive/");
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[2]][2][5] = "Updated remotely";
  });
  f.request.mockClear();
  await f.service.syncDate(f.p.id, "2026-10-24", true);
  expect(
    f.service.applications(f.p.id).find((a) => a.company === "One")!
      .description,
  ).toBe("Updated remotely");
  expect(
    f.request.mock.calls.some((c) =>
      new URL(c[1]).pathname.includes("/values/"),
    ),
  ).toBe(true);
  f.request.mockClear();
  await f.service.syncDate(f.p.id, "2026-10-24", true);
  expect(f.request).toHaveBeenCalledTimes(1);
  f.request.mockClear();
  await f.service.syncDate(f.p.id, "2026-10-24");
  expect(f.request.mock.calls.length).toBeGreaterThan(1);
});

it("syncs a changed date using a combined header and date-index read and keeps other dates lightweight", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const date = "2026-10-24";
  const current = f.service.applications(f.p.id, false, date);
  const other = f.service.applications(f.p.id).filter(app => app.date !== date);
  expect(current.length).toBeGreaterThan(0);
  expect(other.length).toBeGreaterThan(0);
  const historical = f.repo.saveApplication({ ...current[0], id: randomUUID() });
  f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
    tables[f.names[2]][2][5] = "Edited in Sheets";
  });
  f.request.mockClear();
  const reads = vi.spyOn(f.repo, "applications");
  await f.service.syncDate(f.p.id, date, true);
  const updated = f.service.applications(f.p.id, false, date);
  expect(updated.map(app => app.id)).toEqual(current.map(app => app.id));
  expect(updated.some(app => app.description === "Edited in Sheets")).toBe(true);
  expect(reads.mock.calls.every(call => call[2] === date)).toBe(true);
  const otherDateJobs = f.service.otherDateJobs(f.p.id, date);
  expect(otherDateJobs.map(app => app.id).sort()).toEqual(other.map(app => app.id).sort());
  expect(otherDateJobs.every(app => !("description" in app))).toBe(true);
  expect(f.repo.application(f.p.id, historical.id)).toBeDefined();
  const indexReads = f.request.mock.calls.filter(call => decodeURIComponent(call[1]).includes("!B1:B"));
  expect(indexReads).toHaveLength(1);
  expect(new URL(indexReads[0][1]).searchParams.getAll("ranges")).toHaveLength(4);
  reads.mockClear();
  expect(await f.service.syncDate(f.p.id, date, true)).toBe(current.length);
  expect(reads).not.toHaveBeenCalled();
});

it("caches empty dates as loaded instead of resyncing them on every date change", async () => {
  const f = fixture();
  expect(await f.service.syncDate(f.p.id, "2026-10-22", true)).toBe(0);
  f.request.mockClear();
  expect(await f.service.syncDate(f.p.id, "2026-10-22", true)).toBe(0);
  expect(f.request).toHaveBeenCalledTimes(1);
});

it("allocates ten spare rows only when new links extend beyond the bottom of the grid", async () => {
  const f = fixture(),
    title = f.names[2];
  f.transport.files["native-sheet"].rowCounts[title] = f.tables[title].length;
  await f.service.syncDate(f.p.id, "2026-10-23");
  const sample = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Three")!;
  const app = {
    ...sample,
    id: randomUUID(),
    url: "https://example.com/end-of-sheet",
  };
  f.request.mockClear();
  await f.service.append(f.p.id, [app]);
  const request = f.request.mock.calls
    .flatMap((c) => c[3]?.requests || [])
    .find((r: any) => r.appendDimension);
  expect(request.appendDimension.length).toBe(11);
  expect(f.tables[title][5][4]).toBe(app.url);
  expect(f.tables[title].slice(6, 16).every((row) => !row.some(Boolean))).toBe(
    true,
  );
});

it("renumbers only the affected date in column A atomically with inserts and deletes", async () => {
  const f = fixture(),
    title = f.names[2];
  f.tables[title][2][0] = 4;
  f.tables[title][3][0] = 19;
  f.tables[title][4][0] = 88;
  await f.service.syncDate(f.p.id, "2026-10-24");
  const original = f.service
    .applications(f.p.id)
    .find((a) => a.company === "One")!;
  const app = {
    ...original,
    id: randomUUID(),
    url: "https://example.com/numbered",
  };
  f.request.mockClear();
  await f.service.append(f.p.id, [app]);
  expect(f.tables[title].slice(2, 5).map((row) => row[0])).toEqual([1, 2, 3]);
  expect(f.tables[title][5][0]).toBe(88);
  expect(f.tables[title][1][0]).toBeNull();
  const appendWrite = f.request.mock.calls.find((c) =>
    c[3]?.requests?.some((r: any) => r.insertDimension),
  )!;
  expect(
    appendWrite[3].requests.some(
      (r: any) =>
        r.updateCells?.start.columnIndex === 0 &&
        r.updateCells.rows[0].values.length === 1,
    ),
  ).toBe(true);
  const lastWrite = f.request.mock.calls
    .map((call, index) => (call[2] === "POST" ? index : -1))
    .filter((index) => index >= 0)
    .at(-1)!;
  expect(f.request.mock.calls.slice(lastWrite + 1)).toEqual([]);
  f.request.mockClear();
  await f.service.remove(f.p.id, [original.id]);
  expect(f.tables[title].slice(2, 4).map((row) => row[0])).toEqual([1, 2]);
  expect(f.tables[title][4][0]).toBe(88);
  const deleteWrite = f.request.mock.calls.find((c) =>
    c[3]?.requests?.some((r: any) => r.deleteDimension),
  )!;
  expect(
    deleteWrite[3].requests.some(
      (r: any) => r.updateCells?.start.columnIndex === 0,
    ),
  ).toBe(true);
});

it("deduplicates company names ignoring case while preserving internal spaces", async () => {
  const f = fixture();
  await f.service.writeCommon(
    f.p.id,
    ["Acme", "Acme", "ACME", "A C", "AC"],
    ["Temporary", "Temporary", "temporary"],
  );
  expect(f.repo.globalBlacklist()).toEqual(["Acme", "A C", "AC"]);
  expect(f.repo.commonTemporaryBlacklist()).toEqual(["Temporary"]);
  expect(f.tables[f.names[1]].slice(2, 5).map((row) => row[0])).toEqual([
    "Acme",
    "A C",
    "AC",
  ]);
  expect(f.tables[f.names[1]][2][1]).toBe("Temporary");
  expect(f.tables[f.names[1]][3][1]).toBe("");
});

it("cleans only selected application links using bounded identity checks and hyperlink-target writes", async () => {
  const f = fixture(),
    tab = f.names[2];
  f.tables[tab][2][4] = "https://example.com/one?utm_source=test&job=42";
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  f.request.mockClear();
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, url: "https://example.com/one?job=42" }],
    [4],
    [app],
    true,
  );
  expect(f.tables[tab][2][4]).toBe("https://example.com/one?job=42");
  expect(f.repo.application(f.p.id, app.id).url).toBe(
    "https://example.com/one?job=42",
  );
  expect(f.tables[tab][3][4]).toBe("https://example.com/two");
  expect(f.tables[tab][2][5]).toBe("Job text");
  const writes = f.request.mock.calls
    .flatMap((c) => c[3]?.requests || [])
    .filter((r: any) => r.updateCells);
  expect(writes).toHaveLength(1);
  expect(writes[0].updateCells.start.columnIndex).toBe(4);
  expect(
    writes[0].updateCells.rows[0].values[0].userEnteredFormat
      .hyperlinkDisplayType,
  ).toBe("LINKED");
  expect(writes[0].updateCells.fields).toContain(
    "userEnteredFormat.hyperlinkDisplayType",
  );
  expect(writes[0].updateCells.fields).not.toContain("backgroundColor");

  expect(
    writes[0].updateCells.rows[0].values[0].userEnteredValue.formulaValue,
  ).toBe('=HYPERLINK("https://example.com/one?job=42")');
  expect(
    f.request.mock.calls.some((c) =>
      new URL(c[1]).pathname.includes("/values/"),
    ),
  ).toBe(false);
});

it("repairs plain-text hyperlink display even when URL text is already clean", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  // Model a Sheets cell that retains a target but suppresses clickable hyperlink display.
  let displayType = "PLAIN_TEXT",
    target = app.url;
  const request = f.request.getMockImplementation()!;
  f.request.mockImplementation(async (...args) => {
    for (const request of args[3]?.requests || []) {
      const update = request.updateCells,
        format = update?.rows?.[0]?.values?.[0]?.userEnteredFormat;
      if (
        update?.start.columnIndex === 4 &&
        update.fields.includes("userEnteredFormat.hyperlinkDisplayType")
      ) {
        displayType = format.hyperlinkDisplayType;
        target = update.rows[0].values[0].userEnteredValue.formulaValue;
      }
    }
    return request(...args);
  });
  await f.service.updateApplications(f.p.id, [app], [4], [app], true);
  expect(displayType).toBe("LINKED");
  expect(target).toBe(`=HYPERLINK("${app.url}")`);
  expect(f.tables[f.names[2]][2][4]).toBe(app.url);
  expect(f.tables[f.names[2]][2][5]).toBe(app.description);
});

it("rejects a successful URL write when Sheets does not return a clickable target", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  const original = f.request.getMockImplementation()!;
  f.request.mockImplementation(async (...args) => {
    const result = await original(...args);
    if (args[1].includes("effectiveValue.errorValue"))
      for (const sheet of result.sheets || [])
        for (const block of sheet.data || [])
          for (const row of block.rowData || [])
            for (const cell of row.values || []) delete cell.hyperlink;
    return result;
  });
  await expect(
    f.service.updateApplications(f.p.id, [app], [4], [app], true),
  ).rejects.toThrow("did not confirm clickable");
});

it("quotes URL text safely inside HYPERLINK formulas", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  const url = 'https://example.com/job?q="engineer"&id=42';
  await f.service.updateApplications(
    f.p.id,
    [{ ...app, url }],
    [4],
    [app],
    true,
  );
  expect(f.tables[f.names[2]][2][4]).toBe(url);
  expect(f.repo.application(f.p.id, app.id).url).toBe(url);
});

it("grows a new profile's blacklist grid for long shared lists while preserving its own columns", async () => {
  const f = fixture();
  const companies = Array.from({ length: 1100 }, (_, i) => "Common " + i);
  await f.service.writeCommon(f.p.id, companies, ["Temporary"]);
  expect(f.tables[f.names[1]][1101][0]).toBe("Common 1099");
  expect(f.tables[f.names[1]][2][1]).toBe("Temporary");
  expect(f.tables[f.names[1]][2][2]).toBe("Temp Co");
  expect(f.tables[f.names[1]][2][4]).toBe("Python");
  expect(f.transport.files["native-sheet"].rowCounts[f.names[1]]).toBe(1102);
});

it("keeps live copied-row IDs during date refresh when inactive historical duplicates exist", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const live = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  const stale = f.repo.saveApplication({
    ...live,
    id: randomUUID(),
    sheetRow: 1,
    createdAt: live.createdAt - 100,
  });
  const copy = {
    ...live,
    id: randomUUID(),
    sheetRow: 0,
    createdAt: live.createdAt + 100,
  };
  await f.service.append(f.p.id, [copy]);
  await f.service.syncDate(f.p.id, "2026-10-24");
  const ids = f.service.applications(f.p.id).map((a) => a.id);
  expect(ids).toContain(live.id);
  expect(ids).toContain(copy.id);
  expect(ids).not.toContain(stale.id);
});

it("removes a selected row whose application-link cell turns red after the date was cached", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  expect(app.excluded).toBe(false);
  // Conditional formatting can update without changing the file revision or local flags.
  f.transport.files["native-sheet"].red[f.names[2]].add(app.sheetRow);
  expect(await f.service.remove(f.p.id, [app.id], true)).toBe(1);
  expect(f.service.applications(f.p.id).some((a) => a.id === app.id)).toBe(
    false,
  );
  expect(f.tables[f.names[2]].some((row) => row[3] === app.company)).toBe(
    false,
  );
});

it("checks only the freshly synced workflow rows when none are red", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find(a => a.company === "Two")!;
  expect(app.excluded).toBe(false);
  f.request.mockClear();
  await expect(f.service.removeWorkflowRed(f.p.id, [app.id])).resolves.toBe(0);
  const tab = f.names[2].replaceAll("'", "''");
  expect(f.request.mock.calls.map(([, url]) => new URL(url).searchParams.getAll("ranges"))).toEqual([
    [`'${tab}'!A${app.sheetRow}:E${app.sheetRow}`, `'${tab}'!K${app.sheetRow}:L${app.sheetRow}`],
  ]);
});

it("uses verified deletion if a workflow row becomes red after the date refresh", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find(a => a.company === "Two")!;
  expect(app.excluded).toBe(false);
  f.transport.files["native-sheet"].red[f.names[2]].add(app.sheetRow);
  await expect(f.service.removeWorkflowRed(f.p.id, [app.id])).resolves.toBe(1);
  expect(f.service.applications(f.p.id).some(a => a.id === app.id)).toBe(false);
});

it("locates a moved workflow job before acting on a red marker at its old position", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const apps = f.service.applications(f.p.id);
  const one = apps.find(a => a.company === "One")!;
  const two = apps.find(a => a.company === "Two")!;
  const rows = f.tables[f.names[2]];
  [rows[one.sheetRow - 1], rows[two.sheetRow - 1]] = [rows[two.sheetRow - 1], rows[one.sheetRow - 1]];
  const red = f.transport.files["native-sheet"].red[f.names[2]];
  red.delete(one.sheetRow);
  red.add(two.sheetRow);
  await expect(f.service.removeWorkflowRed(f.p.id, [two.id])).resolves.toBe(0);
  expect(f.repo.application(f.p.id, two.id).sheetRow).toBe(one.sheetRow);
  expect(rows[two.sheetRow - 1][3]).toBe("One");
});

it("does not reject red cleanup for an unrelated revision change when current identities and formatting still match", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  const original = f.request.getMockImplementation()!;
  let versions = 0;
  f.request.mockImplementation(async (...args) => {
    if (new URL(args[1]).hostname === "www.googleapis.com" && ++versions === 2)
      f.transport.files["native-sheet"].version++;
    return original(...args);
  });
  expect(await f.service.remove(f.p.id, [app.id], true)).toBe(1);
  expect(f.service.applications(f.p.id).some((a) => a.id === app.id)).toBe(
    false,
  );
});

it("still stops deletion when row identities change during a revision recheck", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  const original = f.request.getMockImplementation()!;
  let versions = 0;
  f.request.mockImplementation(async (...args) => {
    if (new URL(args[1]).hostname === "www.googleapis.com" && ++versions === 2)
      f.transport.mutate("native-sheet", (tables: Record<string, any[][]>) => {
        tables[f.names[2]][app.sheetRow - 1][2] = "Changed job title";
      });
    return original(...args);
  });
  await expect(f.service.remove(f.p.id, [app.id], true)).rejects.toThrow(
    "Job rows changed",
  );
  expect(f.tables[f.names[2]][app.sheetRow - 1][2]).toBe("Changed job title");
  expect(f.service.applications(f.p.id).some((a) => a.id === app.id)).toBe(
    true,
  );
});

it("uses refreshed formatting instead of deleting a job because of an old cached red flag", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  expect(app.excluded).toBe(true);
  f.transport.files["native-sheet"].red[f.names[2]].delete(app.sheetRow);
  expect(await f.service.remove(f.p.id, [app.id], true)).toBe(0);
  expect(
    f.service.applications(f.p.id).find((a) => a.id === app.id)?.excluded,
  ).toBe(false);
  expect(f.tables[f.names[2]][app.sheetRow - 1][3]).toBe("One");
});

it("rebuilds red cleanup from live formatting when it changes during a revision recheck", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "One")!;
  const original = f.request.getMockImplementation()!;
  let versions = 0;
  f.request.mockImplementation(async (...args) => {
    if (
      new URL(args[1]).hostname === "www.googleapis.com" &&
      ++versions === 2
    ) {
      f.transport.files["native-sheet"].version++;
      f.transport.files["native-sheet"].red[f.names[2]].delete(app.sheetRow);
    }
    return original(...args);
  });
  expect(await f.service.remove(f.p.id, [app.id], true)).toBe(0);
  expect(
    f.service.applications(f.p.id).find((a) => a.id === app.id)?.excluded,
  ).toBe(false);
});

it("refreshes red markers for the copied date using grid formatting only, including existing date rows", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  await f.service.syncDate(f.p.id, "2026-10-23");
  const apps = f.service.applications(f.p.id),
    one = apps.find((a) => a.company === "One")!,
    two = apps.find((a) => a.company === "Two")!,
    other = apps.find((a) => a.company === "Three")!;
  const red = f.transport.files["native-sheet"].red[f.names[2]];
  red.delete(one.sheetRow);
  red.add(two.sheetRow);
  red.add(other.sheetRow);
  f.request.mockClear();
  const changes = await f.service.refreshFormatting(f.p.id, [two.id]);
  expect(changes.map((a) => [a.id, a.excluded])).toEqual([
    [one.id, false],
    [two.id, true],
  ]);
  expect(f.repo.application(f.p.id, one.id).excluded).toBe(false);
  expect(f.repo.application(f.p.id, two.id).excluded).toBe(true);
  expect(f.repo.application(f.p.id, other.id).excluded).toBe(other.excluded);
  expect(
    f.request.mock.calls.every(
      (call) => (headerRead(call[1]) || !call[1].includes("/values")) && (!call[2] || call[2] === "GET"),
    ),
  ).toBe(true);
});

it("does not paint a different job when a row moves before its background formatting refresh", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.tables[f.names[2]][app.sheetRow - 1][2] = "Different job";
  await expect(f.service.refreshFormatting(f.p.id, [app.id])).resolves.toEqual([]);
  expect(f.repo.application(f.p.id, app.id).excluded).toBe(app.excluded);
});

it("skips edited or deleted jobs while refreshing valid peers on the copied date", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const one = f.service.applications(f.p.id).find(app => app.company === "One")!;
  const two = f.service.applications(f.p.id).find(app => app.company === "Two")!;
  f.tables[f.names[2]][one.sheetRow - 1][2] = "Edited title";
  const red = f.transport.files["native-sheet"].red[f.names[2]];
  red.add(two.sheetRow);
  await expect(f.service.refreshFormatting(f.p.id, [one.id, two.id])).resolves.toEqual([
    expect.objectContaining({ id: two.id, excluded: true }),
  ]);
  expect(f.repo.application(f.p.id, one.id).excluded).toBe(one.excluded);
  f.tables[f.names[2]].splice(one.sheetRow - 1, 1);
  red.clear();
  await expect(f.service.refreshFormatting(f.p.id, [one.id, two.id])).resolves.toEqual([
    expect.objectContaining({ id: two.id, excluded: false }),
  ]);
  expect(f.repo.application(f.p.id, one.id).excluded).toBe(one.excluded);
  expect(f.repo.application(f.p.id, two.id)).toMatchObject({ sheetRow: two.sheetRow - 1, excluded: false });
});

it("still reports API failures instead of treating them as stale formatting rows", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find(app => app.company === "Two")!;
  f.tables[f.names[2]][app.sheetRow - 1][2] = "Edited title";
  f.request.mockImplementation(async (...args) => {
    if (args[1].includes("/values/") && /!B\d+:E\d+/.test(decodeURIComponent(args[1]))) throw new Error("HTTP 403");
    return f.transport.request(...args);
  });
  await expect(f.service.refreshFormatting(f.p.id, [app.id])).rejects.toThrow("HTTP 403");
});

it("refreshes formatting for blank identity cells using the same placeholders as sheet import", async () => {
  const f = fixture();
  f.tables[f.names[2]][2][2] = "";
  f.tables[f.names[2]][2][3] = "";
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find(app => app.url === "https://example.com/one")!;
  expect(app).toMatchObject({ title: "Untitled job", company: "To review" });
  f.transport.files["native-sheet"].red[f.names[2]].delete(app.sheetRow);
  await expect(f.service.refreshFormatting(f.p.id, [app.id])).resolves.toContainEqual(expect.objectContaining({ id: app.id, excluded: false }));
  expect(f.repo.application(f.p.id, app.id).excluded).toBe(false);
});

it("relocates moved jobs before applying red markers without a full date download", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const apps = f.service.applications(f.p.id);
  const one = apps.find(app => app.company === "One")!, two = apps.find(app => app.company === "Two")!;
  f.transport.mutate("native-sheet", (tables: Record<string, unknown[][]>) => {
    [tables[f.names[2]][2], tables[f.names[2]][3]] = [tables[f.names[2]][3], tables[f.names[2]][2]];
  });
  const red = f.transport.files["native-sheet"].red[f.names[2]];
  red.clear(); red.add(3);
  f.request.mockClear();
  const changes = await f.service.refreshFormatting(f.p.id, [two.id]);
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: one.id, excluded: false }), expect.objectContaining({ id: two.id, excluded: true }),
  ]));
  expect(f.repo.application(f.p.id, one.id)).toMatchObject({ sheetRow: 4, excluded: false });
  expect(f.repo.application(f.p.id, two.id)).toMatchObject({ sheetRow: 3, excluded: true });
  expect(f.request.mock.calls.filter(call => call[1].includes("/values/")).every(call => /!B\d+:E\d+/.test(decodeURIComponent(call[1])))).toBe(true);
});

it("validates a blank job date against its date separator before refreshing formatting", async () => {
  const f = fixture();
  await f.service.syncDate(f.p.id, "2026-10-24");
  const app = f.service.applications(f.p.id).find(app => app.company === "One")!;
  f.tables[f.names[2]][app.sheetRow - 1][1] = "";
  f.transport.files["native-sheet"].red[f.names[2]].delete(app.sheetRow);
  await expect(f.service.refreshFormatting(f.p.id, [app.id])).resolves.toContainEqual(expect.objectContaining({ id: app.id, excluded: false }));
});

it("extends the blacklist grid when saving a large profile TXT import without overwriting shared columns", async () => {
  const f = fixture();
  const expected = await f.service.readBlacklist(f.p.id),
    rows = expected.map((row) => [...row]);
  for (let index = 0; index < 1100; index++) {
    rows[index + 2] ||= [];
    rows[index + 2][2] = "Imported company " + index;
  }
  await f.service.writeBlacklist(f.p.id, rows, expected);
  expect(f.transport.files["native-sheet"].rowCounts[f.names[1]]).toBe(1102);
  expect(f.tables[f.names[1]][1101][2]).toBe("Imported company 1099");
  expect(f.tables[f.names[1]][2][0]).toBe(expected[2][0]);
  expect(f.tables[f.names[1]][2][1]).toBe(expected[2][1]);
  expect(f.tables[f.names[1]][2][4]).toBe("Python");
});

it("searches every word across job columns on Sheets using separate literal query cells", async () => {
  const f = clearFixture(3), rows = f.tables[f.names[2]];
  rows[1][2] = "Full-stack Engineer"; rows[1][3] = "Senior Systems";
  rows[2][2] = "Senior full engineer";
  rows[3][2] = "Full stack engineer";
  const result = await f.service.searchJobs(f.p.id, "  SENIOR  full stack  ");
  expect(result.applications.map(a => a.company)).toEqual(["Senior Systems"]);
  const create = f.request.mock.calls.find(c => c[3]?.requests?.some((r: any) => r.addSheet))!;
  const updates = create[3].requests.find((r: any) => r.updateCells).updateCells;
  expect(updates.rows.map((r: any) => r.values[3]?.userEnteredValue?.stringValue)).toEqual(["senior", "full", "stack"]);
  const formula = updates.rows[1].values[0].userEnteredValue.formulaValue;
  for (const cell of ["$D$1", "$D$2", "$D$3"]) expect(formula).toContain(cell);
  expect(formula).not.toContain("SENIOR");
  expect(f.request.mock.calls.filter(c => c[1].includes("/values/") && !c[1].includes("_Workfolio_Search_")).every(c => decodeURIComponent(c[1]).includes("!A2:O2"))).toBe(true);
});

it("keeps punctuation and formula-looking search terms literal", async () => {
  const f = clearFixture(2), rows = f.tables[f.names[2]];
  rows[1][2] = 'C++ .NET =HYPERLINK("x")';
  rows[2][2] = "C developer";
  const result = await f.service.searchJobs(f.p.id, 'C++ .NET =HYPERLINK("x")');
  expect(result.applications).toHaveLength(1);
  const create = f.request.mock.calls.find(c => c[3]?.requests?.some((r: any) => r.addSheet))!;
  const updates = create[3].requests.find((r: any) => r.updateCells).updateCells;
  expect(updates.rows[2].values[3].userEnteredValue).toEqual({ stringValue: '=hyperlink("x")' });
  expect(updates.rows[1].values[0].userEnteredValue.formulaValue).not.toContain("hyperlink");
});


it.each([false, true])("closes a fully empty gap before the target date section (existing separator: %s)", async (existing) => {
  const f = fixture(), title = f.names[2];
  const previous = [1, "10/23/2026", "Previous", "Yesterday", "https://example.com/yesterday"];
  const later = [1, "10/25/2026", "Later", "Tomorrow", "https://example.com/tomorrow"];
  f.tables[title].splice(1, Infinity, previous, ...Array.from({length:6}, () => []),
    ["", "", existing ? "10/24/2026" : "10/25/2026"],
    ...(existing ? [] : [later]));
  const app = applicationSchema.parse({id:randomUUID(), profileId:f.p.id, date:"2026-10-24", title:"New", company:"Today", url:"https://example.com/today", createdAt:1, updatedAt:1});
  await f.service.append(f.p.id, [app]);
  expect(f.tables[title][2][2]).toBe("10/24/2026");
  expect(f.tables[title][3][4]).toBe(app.url);
  expect(f.tables[title][1]).toEqual(previous);
  if (!existing) expect(f.tables[title].find(row => row[3] === "Tomorrow")).toEqual(later);
  expect(f.repo.application(f.p.id, app.id).sheetRow).toBe(4);
});

it("preserves formulas and extra-column data before an existing date separator while closing only the empty gap", async () => {
  const f = fixture(), title = f.names[2];
  const occupied: string[] = [];
  occupied[16] = '=IF(TRUE,"","")';
  f.tables[title].splice(1, Infinity,
    [1,"10/23/2026","Previous","Yesterday","https://example.com/yesterday"],
    occupied, [], [], [], [], [], ["","","10/24/2026"]);
  const app = applicationSchema.parse({id:randomUUID(), profileId:f.p.id, date:"2026-10-24", title:"New", company:"Today", url:"https://example.com/today", createdAt:1, updatedAt:1});
  await f.service.append(f.p.id, [app]);
  expect(f.tables[title][2][16]).toBe(occupied[16]);
  expect(f.tables[title][3][2]).toBe("10/24/2026");
  expect(f.tables[title][4][4]).toBe(app.url);
});


it("uses fresh sheet positions after yesterday's last jobs are cleared and keeps cached later jobs bound correctly", async () => {
  const f = fixture(), title = f.names[2];
  const yesterday = Array.from({length:7}, (_,i) => [i+1,"10/23/2026","Old job","Yesterday",`https://example.com/old-${i}`]);
  f.tables[title].splice(1, Infinity, ...yesterday, ["","","10/24/2026"],
    [1,"10/24/2026","Existing","Today","https://example.com/existing-today"],
    ["","","10/25/2026"], [1,"10/25/2026","Later","Tomorrow","https://example.com/later"]);
  await f.service.syncDate(f.p.id, "2026-10-24");
  await f.service.syncDate(f.p.id, "2026-10-25");
  const existing = f.service.applications(f.p.id).find(a => a.url === "https://example.com/existing-today")!;
  const later = f.service.applications(f.p.id).find(a => a.url === "https://example.com/later")!;
  f.transport.mutate("native-sheet", (tables: any) => {
    for (let i=2;i<=7;i++) tables[title][i]=[];
  });
  const app = applicationSchema.parse({...existing,id:randomUUID(),url:"https://example.com/added-today"});
  await f.service.append(f.p.id, [app]);
  expect(f.tables[title][2][2]).toBe("10/24/2026");
  expect(f.tables[title][3][4]).toBe(existing.url);
  expect(f.tables[title][4][4]).toBe(app.url);
  expect(f.tables[title][6][4]).toBe(later.url);
  expect(f.repo.application(f.p.id, existing.id).sheetRow).toBe(4);
  expect(f.repo.application(f.p.id, app.id).sheetRow).toBe(5);
  expect(f.repo.application(f.p.id, later.id).sheetRow).toBe(7);
});


it("checks blank space after the target section at its original row before atomically closing the preceding gap", async () => {
  const f = fixture(), title = f.names[2];
  const occupied: string[] = [];
  occupied[16] = "Keep this extra-column data";
  f.tables[title].splice(1, Infinity,
    [1,"10/23/2026","Previous","Yesterday","https://example.com/yesterday"],
    [], [], [], [], [], [], ["","","10/24/2026"],
    [1,"10/24/2026","Existing","Today","https://example.com/existing"],
    occupied, ["","","10/25/2026"]);
  const app = applicationSchema.parse({id:randomUUID(), profileId:f.p.id, date:"2026-10-24", title:"New", company:"Today", url:"https://example.com/today", createdAt:1, updatedAt:1});
  await f.service.append(f.p.id, [app]);
  expect(f.tables[title][2][2]).toBe("10/24/2026");
  expect(f.tables[title][4][4]).toBe(app.url);
  expect(f.tables[title][5][16]).toBe(occupied[16]);
  expect(f.tables[title][6][2]).toBe("10/25/2026");
});


it("sorts and renumbers date jobs atomically across separated groups without numbering separators or blank rows", async () => {
  const f = fixture(), title = f.names[2];
  f.tables[title].splice(1, Infinity,
    ["","","10/24/2026"],
    [90,"10/24/2026","Z","Zed","https://example.com/z","","React"],
    [80,"10/24/2026","A","Alpha","https://example.com/a","","Python"],
    [], ["","","10/24/2026"],
    [60,"10/24/2026","Only","Only","https://example.com/only","","Java"],
    [99,"10/23/2026","Other","Other","https://example.com/other","","Go"]);
  const beforeOther=[...f.tables[title][7]];
  await f.service.sortByStack(f.p.id,"2026-10-24");
  expect([2,3,6].map(row=>f.tables[title][row][0])).toEqual([1,2,3]);
  expect(f.tables[title][2][3]).toBe("Alpha");
  expect(f.tables[title][4]).toEqual([]);
  expect(f.tables[title][1]).toEqual(["","","10/24/2026"]);
  expect(f.tables[title][5]).toEqual(["","","10/24/2026"]);
  expect(f.tables[title][7]).toEqual(beforeOther);
  const writes=f.request.mock.calls.filter(c=>c[3]?.requests?.some((r:any)=>r.sortRange));
  expect(writes).toHaveLength(1);
  expect(writes[0][3].requests.some((r:any)=>r.updateCells?.start.columnIndex===0)).toBe(true);
});
it("repairs the sequence number when sorting a date with only one job", async () => {
  const f=fixture(),title=f.names[2];
  f.tables[title][4][0]=75;
  await f.service.sortByStack(f.p.id,"2026-10-23","desc");
  expect(f.tables[title][4][0]).toBe(1);
  expect(f.tables[title][2][0]).toBe(1);
  expect(f.tables[title][3][0]).toBe(2);
});


it("makes existing company-list named ranges open-ended when saving shared blacklists and growing the grid", async () => {
  const f=fixture(),title=f.names[1], file=f.transport.files["native-sheet"];
  const range=(column:number)=>({sheetId:file.ids[title],startRowIndex:2,endRowIndex:3,startColumnIndex:column,endColumnIndex:column+1});
  const managed=[0,1,2].map(column=>({namedRangeId:"company-"+column,name:"Companies"+column,range:range(column)}));
  const other=[
    {namedRangeId:"stacks",name:"AllowedStacks",range:range(4)},
    {namedRangeId:"header",name:"Header",range:{...range(0),startRowIndex:0,endRowIndex:2}},
    {namedRangeId:"subset",name:"SpecificSubset",range:{...range(0),startRowIndex:10,endRowIndex:20}},
    {namedRangeId:"other-sheet",name:"OtherSheet",range:{...range(0),sheetId:file.ids[f.names[3]]}},
    {namedRangeId:"already-open",name:"AlreadyOpen",range:{sheetId:file.ids[title],startRowIndex:2,startColumnIndex:0,endColumnIndex:1}},
  ];
  file.namedRanges=structuredClone([...managed,...other]);
  await f.service.writeCommon(f.p.id,Array.from({length:1100},(_,i)=>"Company "+i),["Temporary"]);
  for (const named of managed) {
    const {endRowIndex,...openRange}=named.range;
    expect(file.namedRanges.find((n:any)=>n.namedRangeId===named.namedRangeId)).toEqual({...named,range:openRange});
  }
  expect(file.namedRanges.slice(3)).toEqual(other);
  const writes=f.request.mock.calls.filter(c=>c[3]?.requests?.some((r:any)=>r.updateNamedRange));
  expect(writes).toHaveLength(1);
  expect(writes[0][3].requests.some((r:any)=>r.appendDimension)).toBe(true);
  expect(file.rowCounts[title]).toBe(1102);
  f.request.mockClear();
  await f.service.writeCommon(f.p.id,["Another company"]);
  expect(f.request.mock.calls.some(c=>c[3]?.requests?.some((r:any)=>r.updateNamedRange))).toBe(false);
});
it("repairs named company ranges on profile blacklist saves, including saves with unchanged values", async () => {
  const f=fixture(),title=f.names[1], file=f.transport.files["native-sheet"];
  const original={namedRangeId:"profile",name:"AccountCompanies",range:{sheetId:file.ids[title],startRowIndex:2,endRowIndex:3,startColumnIndex:2,endColumnIndex:3}};
  file.namedRanges=[structuredClone(original)];
  const expected=await f.service.readBlacklist(f.p.id);
  await f.service.writeBlacklist(f.p.id,expected,expected);
  expect(file.namedRanges[0].range).toEqual({sheetId:file.ids[title],startRowIndex:2,startColumnIndex:2,endColumnIndex:3});
  expect(file.namedRanges[0].name).toBe(original.name);
  expect(f.tables[title][2][0]).toBe("Shared Co");
});


function blacklistFormattingFixture() {
  const f=fixture(), file=f.transport.files["native-sheet"], links=f.names[2];
  file.namedRanges=[{namedRangeId:"company-list",name:"CompanyBlacklist",range:{sheetId:file.ids[f.names[1]],startRowIndex:2,endRowIndex:3,startColumnIndex:0,endColumnIndex:1}}];
  const rule=(formula:string,title=links)=>({ranges:[{sheetId:file.ids[title],startRowIndex:2,endRowIndex:100,startColumnIndex:4,endColumnIndex:5}],booleanRule:{condition:{type:"CUSTOM_FORMULA",values:[{userEnteredValue:formula}]},format:{backgroundColor:{red:1},textFormat:{strikethrough:true}}}});
  file.conditionalFormats[links]=[
    rule('=$G3="Python"'),
    rule('=COUNTIF(INDIRECT("CompanyBlacklist"),$D3)>0'),
    rule('=COUNTIF(CompanyBlacklistExtra,$D3)>0'),
    rule('=COUNTIF(companyblacklist,$D3)>0'),
  ];
  file.conditionalFormats["O'Neil - Links - old"]=[rule('=COUNTIF(CompanyBlacklist,$D3)>0',"O'Neil - Links - old")];
  file.conditionalFormats[f.names[3]]=[rule('=$B3="Example"',f.names[3])];
  return {...f,file,links};
}
it.each(["shared","profile"])("reapplies only dependent conditional rules after the %s blacklist values are saved, preserving order and formatting", async mode => {
  const f=blacklistFormattingFixture(), before=structuredClone(f.file.conditionalFormats);
  if (mode==="shared") await f.service.writeCommon(f.p.id,["New company"]);
  else {
    const expected=await f.service.readBlacklist(f.p.id), rows=structuredClone(expected);
    rows[2][2]="New profile company";
    await f.service.writeBlacklist(f.p.id,rows,expected);
  }
  expect(f.file.conditionalFormats).toEqual(before);
  const ruleWrites=f.request.mock.calls.filter(c=>c[3]?.requests?.some((r:any)=>r.deleteConditionalFormatRule));
  expect(ruleWrites).toHaveLength(1);
  const requests=ruleWrites[0][3].requests;
  expect(requests.filter((r:any)=>r.deleteConditionalFormatRule).map((r:any)=>r.deleteConditionalFormatRule)).toEqual([
    {sheetId:f.file.ids[f.links],index:1},
    {sheetId:f.file.ids[f.links],index:3},
    {sheetId:f.file.ids["O'Neil - Links - old"],index:0},
  ]);
  expect(requests[1].addConditionalFormatRule.rule).toEqual(before[f.links][1]);
  const rulesAt=f.request.mock.calls.indexOf(ruleWrites[0]);
  const valuesAt=f.request.mock.calls.findIndex(c=>c[1].includes("/values:batchUpdate"));
  expect(rulesAt).toBeGreaterThan(valuesAt);
  expect(ruleWrites[0][4]).toBe(false);
});
it("refreshes dependent rules again when named ranges are already open-ended, including a save with unchanged profile values", async () => {
  const f=blacklistFormattingFixture();
  delete f.file.namedRanges[0].range.endRowIndex;
  const expected=await f.service.readBlacklist(f.p.id);
  await f.service.writeBlacklist(f.p.id,expected,expected);
  expect(f.request.mock.calls.some(c=>c[3]?.requests?.some((r:any)=>r.updateNamedRange))).toBe(false);
  expect(f.request.mock.calls.some(c=>c[3]?.requests?.some((r:any)=>r.addConditionalFormatRule))).toBe(true);
});
it("keeps rule changes made during the blacklist save by fetching the latest conditional rules after writing values", async () => {
  const f=blacklistFormattingFixture();
  f.request.mockImplementation(async (...args)=>{
    const result=await f.transport.request(...args);
    if(args[1].includes("/values:batchUpdate")) {
      f.file.conditionalFormats[f.links][1].booleanRule.format.textFormat.bold=true;
      f.file.conditionalFormats[f.links][1].ranges[0].endRowIndex=500;
    }
    return result;
  });
  await f.service.writeCommon(f.p.id,["New company"]);
  expect(f.file.conditionalFormats[f.links][1].booleanRule.format.textFormat.bold).toBe(true);
  expect(f.file.conditionalFormats[f.links][1].ranges[0].endRowIndex).toBe(500);
});
it("reports formatting refresh failure separately after saving blacklist data without losing the existing rules", async () => {
  const f=blacklistFormattingFixture(),before=structuredClone(f.file.conditionalFormats);
  f.request.mockImplementation(async(...args)=>{
    if(args[3]?.requests?.some((r:any)=>r.addConditionalFormatRule)) throw new Error("HTTP 503");
    return f.transport.request(...args);
  });
  await expect(f.service.writeCommon(f.p.id,["Saved company"])).rejects.toThrow("Blacklist saved, but refreshing its conditional formatting failed: HTTP 503");
  expect(f.tables[f.names[1]][2][0]).toBe("Saved company");
  expect(f.file.conditionalFormats).toEqual(before);
});


it("syncs default profile answers into Info for configured profiles without requiring value changes", async () => {
  const f=fixture();
  const p=f.repo.saveProfile({...f.p,fieldDefinitions:defaultProfileFields});
  const secret=f.repo.privateProfile(p.id);
  await f.service.syncConfiguredInfo(p.id,p,secret,p);
  expect(f.tables[f.names[3]]).toContainEqual(["Work Authorization","US Citizen"]);
  expect(f.tables[f.names[3]]).toContainEqual(["Ethnicity","East Asian"]);
  expect(f.tables[f.names[3]]).toContainEqual(["Country","US"]);
  expect(f.tables[f.names[3]]).toContainEqual(["Disability","No"]);
  const writes=f.request.mock.calls.filter(c=>c[1].includes("/values:batchUpdate")).length;
  await f.service.syncConfiguredInfo(p.id,p,secret,p);
  expect(f.request.mock.calls.filter(c=>c[1].includes("/values:batchUpdate")).length).toBe(writes);
});
