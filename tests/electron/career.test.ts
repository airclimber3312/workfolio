import { importSheetTables } from "../../electron/features/career/sheetData";
import { profilePdfLocation } from "../../electron/features/career/localOutput";
const importedTemplates = {
  resume: "<html><body>{{content}}</body></html>",
  cover: "<html><body>{{coverLetterBody}}</body></html>",
};
import { normalizeTemplate } from "../../electron/features/career/templateImport";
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
  logHeaders,
  applicationRow,
  parseTsv,
  serializeTsv,
  importLogRows,
  parseBlacklistRows,
} from "../../electron/features/career/tabular";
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
import {
  salaryFromDescription,
  salaryRangeLabel,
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
  data: {
    content: "Experienced engineer",
    coverLetterBody: "Dear team,\n\nI build APIs.",
  },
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
  it("extracts posted ranges and displays final salary values without adjustments", () => {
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
    const profile = p(),
      job = { ...a(profile.id), salaryMin: 100000, salaryMax: 150000 };
    expect(salaryRangeLabel(job)).toBe("Est: $100k - $150k");
    expect(job.salaryMax).toBe(150000);
  });
  it("encrypts private fields, isolates profile ownership and cascades only the selected profile", () => {
    const f = fixture();
    try {
      const one = f.repo.saveProfile(p(), {
          extraFields: {},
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
      expect(f.repo.privateProfile(one.id).ssn).toBe("000001234");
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
      expect(s).toHaveLength(18);
      expect(s).toMatch(/[A-Z]/);
      expect(s).toMatch(/[a-z]/);
      expect(s).toMatch(/[0-9]/);
      expect(s).toMatch(/[@$!%*?^&_#]/);
      expect(s).toMatch(/^[A-Za-z0-9@$!%*?^&_#]+$/);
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
    expect(
      importLogRows(
        profile.id,
        [logHeaders, ...[1, 2].map(() => applicationRow(job, 0))],
        [job],
      ),
    ).toHaveLength(1);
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
      templateFields: [{ key: "customValue", value: "SECRET_CUSTOM_VALUE" }],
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
                  content:
                    "```json\n" +
                    JSON.stringify({
                      status: "Done",
                      data: {
                        content: result.summary,
                        coverLetterBody: result.coverLetter,
                      },
                    }) +
                    "\n```",
                },
              },
            ],
          }),
        );
      }),
    );
    expect(
      await generateCareer(
        "test-key",
        "test-model",
        profile,
        a(profile.id),
        undefined,
        importedTemplates,
      ),
    ).toMatchObject({
      status: "Done",
      data: { content: result.summary, coverLetterBody: result.coverLetter },
    });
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
      generateCareer(
        "test-key",
        "test-model",
        profile,
        a(profile.id),
        undefined,
        importedTemplates,
      ),
    ).rejects.toThrow("invalid resume JSON");
  });
  it("escapes generated fields and removes active HTML while retaining print styling", () => {
    const profile = { ...p(), name: "<script>alert(1)</script>" },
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

it("renders imported social-link conditionals only when the corresponding profile value exists", () => {
  const template = sanitizeDocument(
    normalizeTemplate(
      '<html><body><span>Contact</span><? if (data.linkedin) { ?> | <a href="<?= data.linkedin ?>">LinkedIn</a><? } ?><? if (data.github) { ?> | <a href="{data.github}">GitHub</a><? } ?>{{content}}</body></html>',
      "cover",
    ),
  );
  const profile = p();
  const empty = renderDocument(
    profile,
    a(profile.id),
    result,
    "cover",
    template,
  );
  expect(empty).not.toMatch(/LinkedIn|GitHub|\{\{#if|\{\{\/if/);
  expect(empty).toContain("<span>Contact</span>");
  expect(empty).not.toContain(" | ");
  const linked = renderDocument(
    { ...profile, linkedin: "https://www.linkedin.com/in/example", github: "" },
    a(profile.id),
    result,
    "cover",
    template,
  );
  expect(linked).toContain(
    '<a href="https://www.linkedin.com/in/example">LinkedIn</a>',
  );
  expect(linked).not.toContain("GitHub");
  const both = renderDocument(
    {
      ...profile,
      linkedin: "https://www.linkedin.com/in/example",
      github: "https://github.com/example",
    },
    a(profile.id),
    result,
    "cover",
    template,
  );
  expect(both).toContain('<a href="https://github.com/example">GitHub</a>');
  expect(both).not.toContain("{{");
});

it("keeps exact generated template fields inside data without reinterpreting their names", async () => {
  const profile = p(),
    job = a(profile.id);
  const data = {
    content: "Exact generated content",
    coverLetterBody: "Exact generated cover body",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: JSON.stringify({ status: "Done", data }) },
              },
            ],
          }),
        ),
    ),
  );
  expect(
    (
      await generateCareer(
        "key",
        "model",
        profile,
        job,
        undefined,
        importedTemplates,
      )
    ).data,
  ).toEqual(data);
});

it("keeps an app-only profile label stable while Info updates full/preferred names and labels are edited", () => {
  const f = fixture();
  try {
    const p = f.repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        label: "Aaron - Account 1",
        name: "Alex Lew",
        preferredName: "Aaron",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const location = profilePdfLocation(
      p,
      { date: "2026-10-27", company: "Acme" },
      "resume",
    );
    importSheetTables(
      f.repo,
      p,
      [],
      [],
      [
        ["Name:", "Alex Updated"],
        ["Preferred Name:", "A. Lew"],
      ],
    );
    expect(f.repo.profile(p.id)).toMatchObject({
      label: "Aaron - Account 1",
      name: "Alex Updated",
      preferredName: "A. Lew",
    });
    const current = f.repo.profile(p.id);
    const renamed = f.repo.saveProfile({
      ...current,
      label: "Bidding profile",
    });
    expect(renamed.name).toBe(current.name);
    expect(renamed.preferredName).toBe(current.preferredName);
    expect(
      profilePdfLocation(
        { ...renamed, name: p.name, preferredName: p.preferredName },
        { date: "2026-10-27", company: "Acme" },
        "resume",
      ),
    ).toEqual(location);
    expect(professionalData(renamed)).not.toHaveProperty("label");
    const legacy = { ...p };
    delete (legacy as any).label;
    f.db.connection
      .prepare("UPDATE career_profiles SET data=? WHERE id=?")
      .run(JSON.stringify(legacy), p.id);
    expect(f.repo.profile(p.id).label).toBe("Aaron");
    f.repo.saveProfile(
      profileSchema.parse({
        ...legacy,
        name: "Changed later",
        preferredName: "Changed preferred",
      }),
    );
    expect(f.repo.profile(p.id).label).toBe("Aaron");
  } finally {
    f.dispose();
  }
});
