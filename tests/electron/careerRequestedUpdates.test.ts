import { it, expect, vi, afterEach } from "vitest";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  profileSchema,
  applicationSchema,
  generatedSchema,
} from "../../shared/career";
import {
  resumeJsonContract,
  selectedProfileTemplates,
} from "../../shared/careerJson";
import { profileTemplateValues } from "../../shared/careerTemplateData";
import {
  birthdayDateInput,
  birthdayMonthDay,
  importedBirthday,
  ssnLastFour,
} from "../../shared/careerIdentity";
import {
  CareerModelOutputError,
  canRetryGeneration,
} from "../../electron/features/career/generationControl";
import { generateCareer } from "../../electron/features/career/poe";
import {
  renderDocument,
  sanitizeDocument,
} from "../../electron/features/career/documents";
import { normalizeTemplate } from "../../electron/features/career/templateImport";
import { registerCareerBatch } from "../../electron/features/career/batch";
import { CareerRepository } from "../../electron/features/career/repository";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
afterEach(() => vi.unstubAllGlobals());
const root = path.resolve("docs/profiles/aaron");
function fixture() {
  const p = profileSchema.parse({
    id: randomUUID(),
    name: "Candidate",
    preferredName: "Preferred",
    email: "profile@example.com",
    createdAt: 1,
    updatedAt: 1,
  });
  const a = applicationSchema.parse({
    id: randomUUID(),
    profileId: p.id,
    title: "Engineer",
    company: "Company",
    description: "Verified job text",
    url: "https://example.com/job",
    date: "2026-10-26",
    createdAt: 1,
    updatedAt: 1,
  });
  return { p, a };
}
const templates = {
  resume: "<html><h1>{{data.title}}</h1><div>{{data.experience}}</div></html>",
  cover: "<html>{{data.coverLetterBody}}</html>",
};
const good = {
  status: "Done",
  data: {
    title: "Verified title",
    experience: "Verified experience",
    coverLetterBody: "Dear team, verified cover content.",
  },
};
it("preserves birth years and leading-zero SSN suffixes", () => {
  expect(ssnLastFour("123-45-0059")).toBe("0059");
  expect(birthdayMonthDay("1990-09-11")).toBe("09/11");
  expect(birthdayDateInput("09/11/1990")).toBe("1990-09-11");
  expect(importedBirthday("1990-09-11", "09/11")).toBe("1990-09-11");
});
it("keeps original profile facts but uses exactly the selected HTML's camelCase data keys", async () => {
  const { p, a } = fixture();
  p.tailoringPrompt = fs.readFileSync(
    path.join(root, "resume-cover-prompt.txt"),
    "utf8",
  );
  p.bidPrompt = "SECRET_BID_ANSWERS";
  const resume = normalizeTemplate(
    fs.readFileSync(path.join(root, "resume.html"), "utf8"),
    "resume",
  );
  const cover = normalizeTemplate(
    fs.readFileSync(path.join(root, "cover-letter.html"), "utf8"),
    "cover",
  );
  const contract = resumeJsonContract(resume, cover, p);
  const response = contract.example;
  response.data.observeAiInvestigationAchievements = "Verified project bullet";
  let sent: any;
  const fetcher = vi.fn(async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(response) } }],
      }),
    );
  });
  vi.stubGlobal("fetch", fetcher);
  const result = await generateCareer("key", "model", p, a, undefined, {
    resume,
    cover,
  });
  expect(sent.messages[0].content.includes(p.tailoringPrompt)).toBe(true);
  expect(JSON.stringify(sent).includes("SECRET_BID_ANSWERS")).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(result.data).toEqual(response.data);
  const html = renderDocument(p, a, result, "resume", resume);
  expect(html).toContain("Verified project bullet");
  expect(html).not.toContain("{{data.");
  expect((html.match(/class="project"/g) || []).length).toBeGreaterThanOrEqual(
    8,
  );
});
it("automatically retries malformed JSON and then accepts the exact nested data contract", async () => {
  const { p, a } = fixture();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "career-json-retry-"));
  const db = new WorkspaceDatabase(folder),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    repo.saveProfile(p);
    repo.saveApplication(a);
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
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        generate: async () => {
          await generateCareer("key", "model", p, a, undefined, templates);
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
it("keeps contracts profile-specific and excludes fixed contact, custom, and automatic values", () => {
  const { p } = fixture();
  p.templateFields = [{ key: "teamName", value: "LOCAL_ONLY_VALUE" }];
  const a = resumeJsonContract(
    "{{data.alphaProjectHtml}} {{data.email}} {{data.teamName}}",
    "{{data.today}} {{data.coverLetterBody}}",
    p,
  );
  const b = resumeJsonContract(
    "{{data.betaProjectHtml}}",
    "{{data.coverLetterBody}}",
    p,
  );
  expect(a.example.data).toHaveProperty("alphaProjectHtml");
  expect(a.example.data).not.toHaveProperty("betaProjectHtml");
  expect(a.example.data).not.toHaveProperty("email");
  expect(a.example.data).not.toHaveProperty("teamName");
  expect(a.example.data).not.toHaveProperty("today");
  expect(b.example.data).not.toHaveProperty("alphaProjectHtml");
  expect(a.localKeys).toEqual(["email", "teamName", "today"]);
  expect(resumeJsonContract("", "", "old prompt").kind).toBe("missing");
  expect(
    selectedProfileTemplates(
      { id: "a", defaultResumeTemplate: "one", defaultCoverTemplate: "two" },
      [
        { id: "one", profileId: "b", kind: "resume", html: "{{data.title}}" },
        {
          id: "two",
          profileId: "a",
          kind: "cover",
          html: "{{data.coverLetterBody}}",
        },
      ],
    ).complete,
  ).toBe(false);
});
it("renders data keys without aliases and inserts local profile values without sending them as generated fields", () => {
  const { p, a } = fixture();
  p.templateFields = [{ key: "teamName", value: "Local <team>" }];
  const template = sanitizeDocument(
    normalizeTemplate(
      '<html><h1>{{data.title}}</h1><div>{{data.experience}}</div><div>{{data.coverLetterBody}}</div><p>{{data.name}} {{data.email}} {{data.teamName}}</p><time>{{data.today}}</time><? if (data.github) { ?> | <a href="<?= data.github ?>">GitHub</a><? } ?></html>',
      "resume",
    ),
  );
  const result = generatedSchema.parse(good);
  const html = renderDocument(p, a, result, "resume", template);
  expect(html).toContain("Verified title");
  expect(html).toContain("Verified experience");
  expect(html).toContain("Dear team, verified cover content.");
  expect(html).toContain("Candidate");
  expect(html).toContain("profile@example.com");
  expect(html).toContain("Local &lt;team&gt;");
  expect(html).not.toContain("{{");
  expect(html).not.toContain("GitHub");
  expect(() =>
    renderDocument(
      p,
      a,
      generatedSchema.parse({
        status: "Done",
        data: { title: "Missing fields" },
      }),
      "resume",
      template,
    ),
  ).toThrow("Missing template value: data.experience");
});
it("rejects missing, wrong-case, extra, flat, and snake_case response fields rather than corrupting a document", async () => {
  const { p, a } = fixture();
  for (const bad of [
    { status: "Done", title: "flat" },
    { status: "Done", data: { ...good.data, Title: "wrong case" } },
    { status: "Done", data: { ...good.data, cover_letter: "wrong key" } },
    { status: "Done", data: { title: "only title" } },
  ]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify(bad) } }],
            }),
          ),
      ),
    );
    await expect(
      generateCareer("key", "model", p, a, undefined, templates),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_JSON" });
  }
});
it("normalizes syntax while preserving camelCase identifiers and rejects unsupported code", () => {
  const html = normalizeTemplate(
    '<html><?= data.title ?><?!= data.experience ?> {{data.coverLetterBody}} <a href="{data.linkedin}">Profile</a></html>',
    "resume",
  );
  expect(html).toContain("{{data.title}}");
  expect(html).toContain("{{data.experience}}");
  expect(html).toContain("{{data.coverLetterBody}}");
  expect(html).not.toContain("{{{");
  expect(() =>
    normalizeTemplate("<html>{{data.cover_letter}}</html>", "cover"),
  ).toThrow("camelCase");
  expect(() =>
    normalizeTemplate("<html>{{data.title}}<? malicious() ?></html>", "resume"),
  ).toThrow("Unsupported Apps Script logic");
});
it("saves custom template fields separately per profile and keeps linked Contact values current", () => {
  const { p } = fixture();
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), "career-template-fields-"),
  );
  const db = new WorkspaceDatabase(folder),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  try {
    repo.saveProfile({
      ...p,
      templateFields: [{ key: "teamName", value: "Alpha" }],
    });
    const other = repo.saveProfile({
      ...p,
      id: randomUUID(),
      email: "other@example.com",
      templateFields: [{ key: "teamName", value: "Beta" }],
    });
    expect(profileTemplateValues(repo.profile(p.id)).teamName).toBe("Alpha");
    expect(profileTemplateValues(repo.profile(other.id)).teamName).toBe("Beta");
    repo.saveProfile({ ...repo.profile(p.id), email: "updated@example.com" });
    expect(profileTemplateValues(repo.profile(p.id)).email).toBe(
      "updated@example.com",
    );
    for (const templateFields of [
      [{ key: "team_name", value: "bad" }],
      [{ key: "email", value: "collision" }],
      [
        { key: "teamName", value: "one" },
        { key: "teamName", value: "two" },
      ],
    ])
      expect(() => profileSchema.parse({ ...p, templateFields })).toThrow();
  } finally {
    db.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
it("requires imported templates before calling AI or rendering a default document", async () => {
  const { p, a } = fixture();
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await expect(generateCareer("key", "model", p, a)).rejects.toThrow(
    "Import and select",
  );
  expect(fetcher).not.toHaveBeenCalled();
  expect(() => renderDocument(p, a, {} as any, "resume")).toThrow(
    "Import and select",
  );
});

it("allows automatic-value overrides except today and applies them using the exact data keys", () => {
  const { p, a } = fixture();
  const changed = profileSchema.parse({
    ...p,
    templateFields: [
      { key: "fullName", value: "Custom full name" },
      { key: "company", value: "Custom company" },
      { key: "date", value: "Custom date" },
      { key: "jobTitle", value: "Custom title" },
    ],
  });
  const values = profileTemplateValues(changed, {
    company: a.company,
    jobTitle: a.title,
    date: a.date,
  });
  expect(values.fullName).toBe("Custom full name");
  expect(values.company).toBe("Custom company");
  expect(values.date).toBe("Custom date");
  expect(values.jobTitle).toBe("Custom title");
  const template =
    "<html>{{data.fullName}} {{data.company}} {{data.date}} {{data.jobTitle}} {{data.today}}</html>";
  const html = renderDocument(
    changed,
    a,
    generatedSchema.parse({ status: "Done", data: {} }),
    "resume",
    template,
  );
  expect(html).toContain("Custom full name");
  expect(html).toContain("Custom company");
  expect(html).toContain("Custom date");
  expect(html).toContain("Custom title");
  expect(() =>
    profileSchema.parse({
      ...p,
      templateFields: [{ key: "today", value: "Fake today" }],
    }),
  ).toThrow();
});

it("renders generated Markdown consistently without inferring raw HTML from field names", () => {
  const { p, a } = fixture();
  const template =
    '<html><head><style>.lines{white-space:pre-line}</style></head><body><h1>{{data.headline}}</h1><div class="lines">{{data.skillLines}}</div><section>{{data.projectHtml}}</section><article>{{data.experience}}</article><p>{{data.coverLetterBody}}</p></body></html>';
  const data = {
    headline: "Independent title",
    skillLines: "Python\nSQL",
    projectHtml: "<li>Literal text</li>",
    experience: "**No formatting**",
    coverLetterBody: "{{data.headline}}",
  };
  const contract = resumeJsonContract(template, "", p);
  expect(
    Object.values(contract.example.data).every(
      (value) => typeof value === "string",
    ),
  ).toBe(true);
  const html = renderDocument(
    p,
    a,
    generatedSchema.parse({ status: "Done", data }),
    "resume",
    template,
  );
  expect(html).toContain(
    '<div class="lines"><div class="career-markdown"><p>Python<br />SQL</p></div></div>',
  );
  expect(html).toContain(
    '<section><div class="career-markdown">&lt;li&gt;Literal text&lt;/li&gt;</div></section>',
  );
  expect(html).toContain(
    '<article><span class="career-markdown"><strong>No formatting</strong></span></article>',
  );
  expect(html).toContain(
    '<p><span class="career-markdown">{{data.headline}}</span></p>',
  );
  expect(html).not.toMatch(/<ul>|<li>/);
  expect(() =>
    renderDocument(
      p,
      a,
      generatedSchema.parse({ data: { ...data, skillLines: ["Array"] } }),
      "resume",
      template,
    ),
  ).toThrow("Template value must be text: data.skillLines");
  const other = "<html><aside>{{data.unrelatedField}}</aside></html>";
  expect(resumeJsonContract(other, "", p).fields).toEqual(["unrelatedField"]);
  expect(
    renderDocument(
      p,
      a,
      generatedSchema.parse({ data: { unrelatedField: "Other profile" } }),
      "cover",
      other,
    ),
  ).toContain(
    '<aside><span class="career-markdown">Other profile</span></aside>',
  );
});
it("keeps template-owned nested conditions separate from literal replacement text", () => {
  const { p, a } = fixture();
  const template =
    "<html>{{#if data.outer}}<div>{{data.outer}}{{#if data.inner}}<b>{{data.inner}}</b>{{/if}}</div>{{/if}}</html>";
  const render = (outer: string, inner: string) =>
    renderDocument(
      p,
      a,
      generatedSchema.parse({ data: { outer, inner } }),
      "resume",
      template,
    );
  expect(render("Shown", "Also shown")).toContain(
    '<div><span class="career-markdown">Shown</span><b><span class="career-markdown">Also shown</span></b></div>',
  );
  expect(render("", "Hidden")).not.toContain("Hidden");
  expect(render("{{/if}}", "")).toContain(
    '<div><span class="career-markdown">{{/if}}</span></div>',
  );
});
it("rejects array and object AI fields even for names that previously implied formatting", async () => {
  const { p, a } = fixture();
  for (const value of [["Python"], { text: "Python" }, 42, true, null]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      status: "Done",
                      data: { skillLines: value, coverLetterBody: "Letter" },
                    }),
                  },
                },
              ],
            }),
          ),
      ),
    );
    await expect(
      generateCareer("key", "model", p, a, undefined, {
        resume: "{{data.skillLines}}",
        cover: "{{data.coverLetterBody}}",
      }),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_JSON" });
  }
});

it("keeps Aaron's active templates and every Done prompt example on the exact same text-only keys", () => {
  const resume = fs.readFileSync(path.join(root, "resume.html"), "utf8"),
    cover = fs.readFileSync(path.join(root, "cover-letter.html"), "utf8"),
    prompt = fs.readFileSync(
      path.join(root, "resume-cover-prompt.txt"),
      "utf8",
    );
  const contract = resumeJsonContract(resume, cover, fixture().p);
  const examples = [
    ...prompt.matchAll(
      /\{\n  "status": "Done",\n  "data": \{[\s\S]*?\n  \}\n\}/g,
    ),
  ].map((match) => JSON.parse(match[0]));
  expect(examples.length).toBe(2);
  for (const example of examples) {
    expect(Object.keys(example.data).sort()).toEqual(
      [...contract.fields].sort(),
    );
    expect(
      Object.values(example.data).every((value) => typeof value === "string"),
    ).toBe(true);
  }
  expect(contract.fields.some((key) => key.endsWith("Html"))).toBe(false);
  expect(contract.fields).toContain("observeAiInvestigationAchievements");
  expect(contract.fields.some((key) => /Achievement\d+$/.test(key))).toBe(
    false,
  );
  expect(resume).toContain("white-space: normal");
  expect(cover).toContain('class="content text-lines"');
  expect(prompt).not.toContain("bold EVERY");
});

it("keeps all project bullets in one Markdown value and renders decoded JSON newlines", () => {
  const { p, a } = fixture();
  const resume = fs.readFileSync(path.join(root, "resume.html"), "utf8"),
    cover = fs.readFileSync(path.join(root, "cover-letter.html"), "utf8"),
    prompt = fs.readFileSync(
      path.join(root, "resume-cover-prompt.txt"),
      "utf8",
    );
  const line = prompt
    .split("\n")
    .find((line) => line.startsWith("Example of one field's JSON value: "))!;
  const bullets = JSON.parse(
    line.slice("Example of one field's JSON value: ".length),
  );
  expect(bullets).toBe(
    "- Designed **reliable service interfaces**.\n- Improved *operational visibility*.",
  );
  const result = resumeJsonContract(resume, cover, p).example;
  result.data.observeAiInvestigationAchievements = bullets;
  const html = renderDocument(
    p,
    a,
    generatedSchema.parse(result),
    "resume",
    resume,
  );
  expect(html).toContain("<ul>");
  expect(html).toContain(
    "<li>Designed <strong>reliable service interfaces</strong>.</li>",
  );
  expect(html).toContain("<li>Improved <em>operational visibility</em>.</li>");
  expect(html).toContain("white-space: normal");
  expect(html).not.toContain("Achievement1");
});

it("infers array fields from loops and renders every item safely with Markdown", async () => {
  const { p, a } = fixture();
  const resume =
    '<html><ul>{{#each data.experience}}<li><a href="https://example.com" title="{{this}}">{{this}}</a> / {{data.name}}</li>{{/each}}</ul>{{#if data.experience}}<p>Experience supplied</p>{{/if}}</html>';
  const cover = "<p>{{data.coverLetterBody}}</p>";
  const data = {
    experience: [
      "**First** achievement",
      "*Second* {{data.name}} <script>bad()</script>",
    ],
    coverLetterBody: "Letter",
  };
  const contract = resumeJsonContract(resume, cover, p);
  expect(contract.fields).toEqual(["experience", "coverLetterBody"]);
  expect(contract.arrayFields).toEqual(["experience"]);
  expect(Array.isArray(contract.example.data.experience)).toBe(true);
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
  const generated = await generateCareer("key", "model", p, a, undefined, {
    resume,
    cover,
  });
  expect(generated.data?.experience).toEqual(data.experience);
  const html = renderDocument(p, a, generated, "resume", resume);
  expect(html.match(/<li>/g)).toHaveLength(2);
  expect(html).toContain("<strong>First</strong>");
  expect(html).toContain("<em>Second</em>");
  expect(html).toContain('title="**First** achievement"');
  expect(html).toContain("{{data.name}}");
  expect(html).not.toContain("<script>");
  expect(html).toContain("Experience supplied");
  const empty = renderDocument(
    p,
    a,
    generatedSchema.parse({ data: { experience: [] } }),
    "resume",
    resume,
  );
  expect(empty).not.toContain("<li");
  expect(empty).not.toContain("Experience supplied");
  expect(() =>
    renderDocument(
      p,
      a,
      generatedSchema.parse({ data: { experience: "text" } }),
      "resume",
      resume,
    ),
  ).toThrow("array of text");
  expect(() =>
    renderDocument(
      p,
      a,
      generated,
      "resume",
      "{{#each data.experience}}{{this}}{{/if}}",
    ),
  ).toThrow("Unexpected closing");
  expect(() =>
    renderDocument(p, a, generated, "resume", "<p>{{data.name}} {{this}}</p>"),
  ).toThrow("must be inside");
});
