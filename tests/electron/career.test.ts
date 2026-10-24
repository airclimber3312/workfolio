import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  randomUUID,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import {
  CareerRepository,
  strongPassword,
  type Cipher,
} from "../../electron/features/career/repository";
import {
  CareerSheets,
  logHeaders,
  applicationRow,
  parseTsv,
  serializeTsv,
  importLogRows,
  parseBlacklistRows,
} from "../../electron/features/career/sheets";
import {
  blockedReason,
  salarySummary,
  overview,
  validateApplication,
} from "../../electron/features/career/jobs";
import {
  professionalData,
  generateCareer,
} from "../../electron/features/career/poe";
import {
  renderDocument,
  sanitizeDocument,
} from "../../electron/features/career/documents";
import {
  profileSchema,
  applicationSchema,
  generatedSchema,
} from "../../shared/career";
import {
  createBackup,
  inspectBackup,
  restoreBackup,
} from "../../electron/features/backup/archive";
import { defaults } from "../../shared/schema";
import ExcelJS from "exceljs";
import { CareerWorkbook } from "../../electron/features/career/workbook";
import {
  salaryFromDescription,
  adjustedSalary,
} from "../../shared/careerSalary";

const p = () =>
  profileSchema.parse({
    id: randomUUID(),
    name: "Test Person",
    experience: "Engineer at Actual Co, 2020–2024. Built reporting APIs.",
    createdAt: 1,
    updatedAt: 1,
  });
const a = (id: string) =>
  applicationSchema.parse({
    id: randomUUID(),
    profileId: id,
    date: "2026-10-17",
    title: "Engineer",
    company: "Hiring Co",
    url: "https://example.com/jobs/123",
    description: "Build reporting APIs.",
    createdAt: 1,
    updatedAt: 1,
  });
const result = generatedSchema.parse({
  summary: "Experienced engineer",
  skills: ["APIs"],
  experience: [
    {
      company: "Actual Co",
      role: "Engineer",
      dates: "2020–2024",
      bullets: ["Built reporting APIs."],
    },
  ],
  education: [],
  coverLetter: "Dear team,\n\nI build APIs.",
  salary: {
    min: 140000,
    max: 180000,
    period: "Annual",
    source: "AI estimate",
    explanation: "Role-based estimate, not verified against live market data.",
  },
  score: 80,
  strengths: ["API experience"],
  gaps: ["No cloud experience supplied"],
});
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workfolio-career-")),
    db = new WorkspaceDatabase(root),
    key = randomBytes(32),
    cipher: Cipher = {
      seal(s) {
        const iv = randomBytes(12),
          c = createCipheriv("aes-256-gcm", key, iv);
        return Buffer.concat([
          iv,
          c.update(s),
          c.final(),
          c.getAuthTag(),
        ]).toString("base64");
      },
      open(s) {
        const b = Buffer.from(s, "base64"),
          d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
        d.setAuthTag(b.subarray(-16));
        return Buffer.concat([
          d.update(b.subarray(12, -16)),
          d.final(),
        ]).toString();
      },
    };
  return {
    db,
    root,
    repo: new CareerRepository(db, cipher),
    dispose() {
      db.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe("career workspace boundaries", () => {
  it("imports the legacy blacklist layout with separate permanent and sixty-day restrictions", () => {
    const parsed = parseBlacklistRows([
      ["Company"],
      [
        "Specific for this Account",
        "For 60-days (from 5/1/2026)",
        "TEMP Names",
        "",
        "Allowed Tech Stacks",
      ],
      ["Permanent Co", "Temporary Co", "Alternate Co", "", "Python"],
    ]);
    expect(parsed.allowedStacks).toEqual(["Python"]);
    expect(parsed.blacklist).toEqual([
      { company: "Permanent Co", until: "", reason: "Profile blacklist" },
      {
        company: "Temporary Co",
        until: "2026-06-30",
        reason: "Temporary company restriction",
      },
      {
        company: "Alternate Co",
        until: "",
        reason: "Temporary name restriction",
      },
    ]);
  });
  it("escapes formula-like clipboard cells without changing numeric salary amounts", () => {
    const pasted = parseTsv(
      serializeTsv(
        [['=HYPERLINK("bad")', "+formula", -5, "https://example.com"]],
        true,
      ),
    );
    expect(pasted[0]).toEqual([
      '\'=HYPERLINK("bad")',
      "'+formula",
      "-5",
      "https://example.com",
    ]);
  });
  it("prefers explicit JD salary and applies configurable adjustments without altering the source range", () => {
    expect(
      salaryFromDescription(
        "The annual base salary is $140,000–$180,000 depending on location.",
      ),
    ).toMatchObject({
      min: 140000,
      max: 180000,
      period: "Annual",
      source: "Job description",
    });
    expect(
      salaryFromDescription("Hourly pay: $70 to $90 per hour."),
    ).toMatchObject({ min: 70, max: 90, period: "Hourly" });
    expect(
      salaryFromDescription("Benefits include a $100-$200 wellness credit."),
    ).toBeUndefined();
    const profile = { ...p(), salaryAdjustmentPercent: 10 },
      job = { ...a(profile.id), salaryMin: 100000, salaryMax: 150000 };
    expect(adjustedSalary(profile, job).annualMax).toBe(165000);
    expect(job.salaryMax).toBe(150000);
  });
  it("creates, pushes and pulls a real four-tab XLSX without Google credentials and preserves unrelated sheets", async () => {
    const f = fixture();
    try {
      const profile = f.repo.saveProfile(p()),
        job = f.repo.saveApplication({
          ...a(profile.id),
          comment: "=not a formula",
        }),
        service = new CareerWorkbook(f.repo),
        file = path.join(f.root, "Applications.xlsx");
      await service.create(profile.id, file);
      let book = new ExcelJS.Workbook();
      await book.xlsx.readFile(file);
      expect(book.worksheets.map((s) => s.name)).toEqual([
        "Overview",
        "Blacklist",
        "Logs",
        "Info",
      ]);
      expect(book.getWorksheet("Logs")!.getCell("J4").type).toBe(
        ExcelJS.ValueType.String,
      );
      book.addWorksheet("Keep me").getCell("A1").value = "Do not change";
      book.getWorksheet("Logs")!.getCell("C4").value = "Edited in sheet";
      await book.xlsx.writeFile(file);
      expect(await service.pull(profile.id)).toBe(1);
      expect(f.repo.application(profile.id, job.id).title).toBe(
        "Edited in sheet",
      );
      f.repo.saveApplication({
        ...f.repo.application(profile.id, job.id),
        comment: "Edited in app",
      });
      await service.push(profile.id);
      book = new ExcelJS.Workbook();
      await book.xlsx.readFile(file);
      expect(book.getWorksheet("Keep me")!.getCell("A1").text).toBe(
        "Do not change",
      );
      expect(book.getWorksheet("Logs")!.getCell("J4").text).toBe(
        "Edited in app",
      );
      expect(
        fs.existsSync(
          path.join(f.root, "workbook-backups", profile.id + ".xlsx"),
        ),
      ).toBe(true);
      expect(f.repo.hasSecret("google:" + profile.id)).toBe(false);
    } finally {
      f.dispose();
    }
  });
  it("encrypts private fields, isolates profile ownership and cascades only the selected profile", () => {
    const f = fixture();
    try {
      const one = f.repo.saveProfile(p(), {
          ssn: "000-00-1234",
          dlNumber: "private-dl",
          emailPassword: "private-password",
          applicationPassword: "private-application",
          dob: "",
          dlState: "",
          dlCountry: "US",
          mvr: "private-mvr",
        }),
        two = f.repo.saveProfile(p());
      const job = f.repo.saveApplication(a(one.id)),
        other = f.repo.saveApplication(a(two.id));
      f.repo.saveDocument({
        id: randomUUID(),
        profileId: one.id,
        applicationId: job.id,
        createdAt: 2,
        model: "test",
        result,
        resumeHtml: "<p>Resume</p>",
        coverHtml: "<p>Cover</p>",
      });
      expect(f.repo.privateProfile(one.id).ssn).toBe("1234");
      expect(JSON.stringify(f.repo.profiles())).not.toContain("private-");
      expect(
        String(
          f.db.connection
            .prepare("SELECT private_data FROM career_profiles WHERE id=?")
            .get(one.id)?.private_data,
        ),
      ).not.toContain("private-");
      expect(() =>
        f.repo.saveApplication({ ...job, profileId: two.id }),
      ).toThrow("another profile");
      expect(() => f.repo.application(two.id, job.id)).toThrow("not found");
      f.repo.deleteProfile(one.id);
      expect(f.repo.applications(two.id)).toEqual([other]);
      expect(
        f.db.connection
          .prepare("SELECT count(*) AS n FROM career_documents")
          .get()?.n,
      ).toBe(0);
    } finally {
      f.dispose();
    }
  });
  it("creates randomized passwords with every required character class", () => {
    const passwords = Array.from({ length: 100 }, strongPassword);
    expect(new Set(passwords).size).toBe(100);
    for (const s of passwords) {
      expect(s).toHaveLength(24);
      expect(s).toMatch(/[A-Z]/);
      expect(s).toMatch(/[a-z]/);
      expect(s).toMatch(/[0-9]/);
      expect(s).toMatch(/[!@#$%&*+\-=?]/);
    }
  });
  it("round-trips multiline sheet cells and idempotently imports profile-local jobs", () => {
    const profile = p(),
      job = {
        ...a(profile.id),
        description: 'Line one\n"Quoted"\ttext',
        comment: '=IMPORTXML("https://example.com")',
      };
    const text = serializeTsv([logHeaders, applicationRow(job, 0)]),
      rows = parseTsv(text),
      imported = importLogRows(profile.id, rows, [job]);
    expect(imported).toHaveLength(1);
    expect(imported[0].id).toBe(job.id);
    expect(imported[0].description).toBe(job.description);
    expect(imported[0].comment).toBe(job.comment);
    expect(() => parseTsv('"unfinished')).toThrow("Unclosed");
    expect(importLogRows(profile.id,[logHeaders,...[1,2].map(()=>applicationRow(job,0))],[job])).toHaveLength(1);
  });
  it("applies blacklist expiration, allowed stacks and configurable salary/bid math", () => {
    const profile = {
        ...p(),
        blacklist: [
          {
            company: "Hiring Co, Inc.",
            until: "2026-10-18",
            reason: "Restricted",
          },
        ],
        allowedStacks: ["Python"],
      },
      job = {
        ...a(profile.id),
        stack: "Python",
        salaryMin: 70,
        salaryMax: 90,
        salaryPeriod: "Hourly" as const,
        status: "Applied" as const,
      };
    expect(blockedReason(profile, job, "2026-10-17")).toContain("Blacklisted");
    expect(blockedReason(profile, job, "2026-10-19")).toBe("");
    expect(
      blockedReason(profile, { ...job, stack: "Java" }, "2026-10-19"),
    ).toContain("not allowed");
    expect(salarySummary(profile, job)).toEqual({
      annualMin: 145600,
      annualMax: 187200,
      hourlyMin: 70,
      hourlyMax: 90,
    });
    expect(overview(profile, [job])[0].bidCost).toBe(0.05);
  });
  it("does not fetch loopback job links", async () => {
    const profile = p();
    const checked = await validateApplication(profile, {
      ...a(profile.id),
      url: "https://127.0.0.1/internal",
    });
    expect(checked.validity).toBe("Uncertain");
    expect(checked.validityReason).toContain("private");
  });
  it("allows only professional facts in requests and validates JSON before saving", async () => {
    const profile = {
      ...p(),
      references: "SECRET_REFERENCE",
      addressHistory: "SECRET_ADDRESS",
      sex: "Male" as const,
      ethnicity: "Asian" as const,
    };
    const exported = professionalData(profile);
    expect(JSON.stringify(exported)).not.toMatch(/SECRET_|ethnicity|sex/);
    let sent: any;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        sent = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "```json\n" + JSON.stringify(result) + "\n```",
                },
              },
            ],
          }),
        );
      }),
    );
    expect(
      await generateCareer("test-key", "test-model", profile, a(profile.id)),
    ).toEqual(result);
    expect(JSON.stringify(sent)).not.toMatch(
      /SECRET_|ethnicity|addressHistory/,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: "not JSON" } }] }),
          ),
      ),
    );
    await expect(
      generateCareer("test-key", "test-model", profile, a(profile.id)),
    ).rejects.toThrow("Nothing was saved");
  });
  it("escapes generated fields and removes active HTML while retaining print styling", () => {
    const profile = { ...p(), preferredName: "<script>alert(1)</script>" },
      html = renderDocument(
        profile,
        a(profile.id),
        result,
        "resume",
        '<html><head><style>@page{size:A4}</style><meta http-equiv="refresh" content="0;url=https://example.com"></head><body onload="alert(1)"><h1>{{name}}</h1>{{content}}<script>bad()</script><iframe src="file:///secret"></iframe></body></html>',
      );
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("@page");
    expect(html).not.toMatch(/<script|onload=|<iframe|http-equiv="refresh"/i);
    expect(
      sanitizeDocument(
        '<img src="https://example.com/track"><a href="javascript:bad()">bad</a>',
      ),
    ).not.toMatch(/src=|javascript:/);
  });
  it("preserves unrelated remote rows and keeps formula-like input as literal strings", async () => {
    const f = fixture();
    try {
      const profile = f.repo.saveProfile({ ...p(), sheetId: "test-sheet" }),
        job = f.repo.saveApplication({
          ...a(profile.id),
          company: '=HYPERLINK("https://example.com")',
        });
      const remote = [
        logHeaders,
        applicationRow(
          { ...a(profile.id), id: randomUUID(), company: "Keep remote" },
          0,
        ),
      ];
      const calls: any[] = [];
      const google = {
        request: vi.fn(async (_id, url, method, body) => {
          calls.push({ url, method, body });
          if (url.includes("?fields=sheets"))
            return {
              sheets: ["Overview", "Blacklist", "Logs", "Info"].map(
                (title,i) => ({ properties: { title,sheetId:i } }),
              ),
            };
          if (url.includes("/values/")) return { values: remote };
          return {};
        }),
      };
      await new CareerSheets(f.repo, google as any).push(profile.id);
      const update=calls.find(c=>c.url.endsWith(':batchUpdate')&&c.body.requests.some((r:any)=>r.updateCells));
      const cells=update.body.requests.filter((r:any)=>r.updateCells?.range.sheetId===2).flatMap((r:any)=>r.updateCells.rows.flatMap((row:any)=>row.values));
      expect(cells.some((cell:any)=>cell.userEnteredValue.stringValue===job.company)).toBe(true);
      expect(cells.some((cell:any)=>cell.userEnteredValue.stringValue==='Keep remote')).toBe(true);
      expect(cells.some((cell:any)=>cell.userEnteredValue.formulaValue?.includes('HYPERLINK'))).toBe(false);

    } finally {
      f.dispose();
    }
  });
  it("includes profile data and encrypted identities in backups, omits credentials, and restores atomically", async () => {
    const f = fixture();
    try {
      f.db.setSettings(defaults);
      const profile = f.repo.saveProfile(p());
      f.repo.setSecret("poe", "test-private-api-key");
      const job = f.repo.saveApplication(a(profile.id)),
        backup = path.join(f.root, "career.wfb.gz");
      await createBackup(f.db, backup);
      const checked = await inspectBackup(backup, f.root);
      expect(checked.manifest.career?.profiles).toHaveLength(1);
      expect(JSON.stringify(checked.manifest)).not.toContain(
        "test-private-api-key",
      );
      f.repo.deleteProfile(profile.id);
      restoreBackup(f.db, checked);
      expect(f.repo.application(profile.id, job.id).title).toBe(job.title);
      checked.manifest.career!.documents.push({
        id: randomUUID(),
        profileId: profile.id,
        applicationId: randomUUID(),
        createdAt: 1,
        model: "test",
        result,
        resumeHtml: "",
        coverHtml: "",
      });
      f.db.replace("notes", [
        { id: randomUUID(), title: "Retain", body: "keep", updatedAt: 1 },
      ]);
      expect(() => restoreBackup(f.db, checked)).toThrow("Invalid career");
      expect(f.db.list<any>("notes")[0].title).toBe("Retain");
      expect(f.repo.application(profile.id, job.id).title).toBe(job.title);
      checked.dispose();
    } finally {
      f.dispose();
    }
  });
});
