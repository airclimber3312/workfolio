import {
  resumeJsonContract,
  standardResumeJson,
} from "../../shared/careerJson";
import { it, expect, vi, afterEach } from "vitest";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { profileSchema, applicationSchema } from "../../shared/career";
import {
  birthdayMonthDay,
  birthdayDateInput,
  importedBirthday,
  ssnLastFour,
} from "../../shared/careerIdentity";
import {
  CareerModelOutputError,
  canRetryGeneration,
} from "../../electron/features/career/generationControl";
import { generateCareer } from "../../electron/features/career/poe";
import { renderDocument } from "../../electron/features/career/documents";
import { normalizeTemplate } from "../../electron/features/career/templateImport";
import { registerCareerBatch } from "../../electron/features/career/batch";
import { CareerRepository } from "../../electron/features/career/repository";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
const root = path.resolve("docs/profiles/aaron");
afterEach(() => vi.unstubAllGlobals());
it("preserves private birth years and leading-zero SSN suffixes", () => {
  expect(ssnLastFour("123-45-0059")).toBe("0059");
  expect(birthdayMonthDay("1990-09-11")).toBe("09/11");
  expect(birthdayDateInput("09/11/1990")).toBe("1990-09-11");
  expect(importedBirthday("1990-09-11", "09/11")).toBe("1990-09-11");
});
it("uses Aaron's original prompt and project-based template without substituting a generic output contract", async () => {
  const prompt = fs.readFileSync(
    path.join(root, "resume-cover-prompt.txt"),
    "utf8",
  );
  const p = profileSchema.parse({
    id: randomUUID(),
    name: "Aaron",
    tailoringPrompt: prompt,
    bidPrompt: "SECRET_BID_ANSWERS",
    createdAt: 1,
    updatedAt: 1,
  });
  const a = applicationSchema.parse({
    id: randomUUID(),
    profileId: p.id,
    title: "Target role",
    company: "Target company",
    url: "https://example.com/job",
    description: "Actual job description",
    date: "2026-10-25",
    createdAt: 1,
    updatedAt: 1,
  });
  let sent: any;
  const response = {
    summary: "A verified summary",
    tech_stack: ["Python"],
    observe_ai_investigation: ["Original-project-bullet"],
    observe_ai_investigation_tech_stack: ["Verified project stack"],
    cover_letter: "Dear team, verified cover content.",
  };
  const fetcher = vi.fn(async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(response) } }],
      }),
    );
  });
  vi.stubGlobal("fetch", fetcher);
  const generated = await generateCareer("key", "model", p, a);
  expect(sent.messages[0].content).toBe(prompt);
  expect(JSON.stringify(sent)).not.toContain("SECRET_BID_ANSWERS");
  expect(fetcher).toHaveBeenCalledTimes(1);
  const template = normalizeTemplate(
    fs.readFileSync(path.join(root, "resume.html"), "utf8"),
    "resume",
  );
  const html = renderDocument(p, a, generated, "resume", template);
  expect(html).toContain("Original-project-bullet");
  expect(html).toContain("Verified project stack");
  expect(html).toContain("Staff Software Engineer");
  expect(html).not.toContain("{{observeAiInvestigationHtml}}");
  expect((html.match(/class="project"/g) || []).length).toBeGreaterThanOrEqual(
    8,
  );
});
it("automatically retries invalid AI JSON and succeeds when the next response is valid", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "career-json-retry-")),
    db = new WorkspaceDatabase(folder),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const prompt = fs.readFileSync(
      path.join(root, "resume-cover-prompt.txt"),
      "utf8",
    );
    const p = repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Aaron",
        tailoringPrompt: prompt,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const a = repo.saveApplication(
      applicationSchema.parse({
        id: randomUUID(),
        profileId: p.id,
        title: "Engineer",
        company: "Example",
        url: "https://example.com/job",
        description: "Actual job",
        date: "2026-10-25",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const good = {
      summary: "Verified summary",
      tech_stack: ["Python"],
      observe_ai_investigation: ["Verified work"],
      cover_letter: "Dear team, actual work.",
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "{bad JSON" } }] }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(good) } }],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    registerCareerBatch(
      (key, callback) => handlers.set(key, callback),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        generate: async () => {
          await generateCareer("key", "model", p, a);
          return {};
        },
        salary: async () => {},
        sync: async () => {},
      },
    );
    handlers.get("career:batch:start")!("tailor", [p.id], [a.id]);
    await vi.waitFor(
      () =>
        expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
      { timeout: 2000 },
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(handlers.get("career:batch:snapshot")!().tasks[0]).toMatchObject({
      state: "Done",
      attempt: 2,
    });
    expect(canRetryGeneration(new CareerModelOutputError())).toBe(true);
  } finally {
    db.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

it("shows the original sheet JSON keys inferred from the imported Aaron template", () => {
  const html = normalizeTemplate(
    fs.readFileSync(path.join(root, "resume.original.html"), "utf8"),
    "resume",
  );
  const contract = resumeJsonContract(html);
  const prompt = fs.readFileSync(
    path.join(root, "resume-cover-prompt.txt"),
    "utf8",
  );
  const original = JSON.parse(prompt.slice(prompt.lastIndexOf("{\n")));
  expect(contract.kind).toBe("projects");
  expect(Object.keys(contract.example).sort()).toEqual(
    Object.keys(original).sort(),
  );
  expect(contract.sections).toHaveLength(16);
  expect(
    resumeJsonContract("{{experience}}", "{{coverLetterBody}}").example,
  ).toBe(standardResumeJson);
});
it("requests and renders the displayed project JSON even without the original prompt", async () => {
  const template = normalizeTemplate(
    fs.readFileSync(path.join(root, "resume.html"), "utf8"),
    "resume",
  );
  const contract = resumeJsonContract(template);
  const p = profileSchema.parse({
    id: randomUUID(),
    name: "Candidate",
    createdAt: 1,
    updatedAt: 1,
  });
  const a = applicationSchema.parse({
    id: randomUUID(),
    profileId: p.id,
    title: "Engineer",
    company: "Example",
    url: "https://example.com",
    description: "Python role",
    date: "2026-10-25",
    createdAt: 1,
    updatedAt: 1,
  });
  let sent: any;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, init) => {
      sent = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(contract.example) } }],
        }),
      );
    }),
  );
  const result = await generateCareer("key", "model", p, a, undefined, {
    resume: template,
  });
  expect(JSON.stringify(sent.messages)).toContain(
    "observe_ai_investigation_tech_stack",
  );
  expect(result.legacySections.observe_ai_investigation).toEqual([
    "Evidence-based project achievement",
  ]);
  expect(renderDocument(p, a, result, "resume", template)).toContain(
    "Evidence-based project achievement",
  );
  const incomplete: Record<string, unknown> = { ...contract.example };
  delete incomplete.observe_apm;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(incomplete) } }],
          }),
        ),
    ),
  );
  await expect(
    generateCareer("key", "model", p, a, undefined, { resume: template }),
  ).rejects.toMatchObject({ code: "INVALID_MODEL_JSON" });
});
