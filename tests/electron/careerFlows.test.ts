import { applicationRow } from "../../electron/features/career/tabular";
import { effectiveSalaryPrompt } from "../../shared/careerSalaryPrompt";
import { it, expect, vi, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { profileSchema, applicationSchema } from "../../shared/career";
import { generateSalary } from "../../electron/features/career/poe";
import { normalizeTemplate } from "../../electron/features/career/templateImport";
afterEach(() => vi.unstubAllGlobals());
const profile = () =>
  profileSchema.parse({
    id: randomUUID(),
    name: "Example",
    city: "San Mateo",
    state: "CA",
    createdAt: 1,
    updatedAt: 1,
  });
const app = (id: string) =>
  applicationSchema.parse({
    id: randomUUID(),
    profileId: id,
    title: "Engineer",
    company: "Example",
    date: "2026-10-24",
    description:
      "California base salary: $130k-$170k. Other locations: $100k-$140k.",
    createdAt: 1,
    updatedAt: 1,
  });
it("uses the supplied Poe salary shape and candidate geography, preserving posted vs estimated sources", async () => {
  const p = profile(),
    a = app(p.id);
  const fetcher = vi.fn(
    async (_input: unknown, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  status: "Done",
                  data: {
                    found: true,
                    isEstimated: false,
                    isRange: true,
                    currency: "$",
                    minAnnualK: 130,
                    maxAnnualK: 170,
                    explanation: "Final posted range",
                  },
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  expect(await generateSalary("test-key", "text-model", p, a)).toMatchObject({
    min: 130000,
    max: 170000,
    period: "Annual",
    source: "Job description",
  });
  const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
  expect(body.messages[1].content).toContain("San Mateo");
  expect(JSON.parse(body.messages[1].content).profile).toHaveProperty(
    "name",
    p.name,
  );
  expect(body.messages[0].content).toContain("2080");
  fetcher.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  status: "Done",
                  data: {
                    found: false,
                    isEstimated: true,
                    isRange: true,
                    currency: "$",
                    minAnnualK: 120,
                    maxAnnualK: 150,
                    explanation: "Final estimated range",
                  },
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
  );
  expect(await generateSalary("test-key", "text-model", p, a)).toMatchObject({
    min: 120000,
    max: 150000,
    source: "AI estimate",
  });
});
it("does not silently convert non-USD posted salary to USD", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (_input: unknown, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "Done",
                    data: {
                      found: true,
                      currency: "CA$",
                      minAnnualK: 130,
                      maxAnnualK: 170,
                      explanation: "Final posted range",
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
    ),
  );
  const p = profile();
  await expect(generateSalary("key", "model", p, app(p.id))).rejects.toThrow(
    "this profile requires USD",
  );
});
it("imports supplied cover conditionals as presentation while rejecting executable template logic", () => {
  const html =
    '<html><body><?= data.candidateName ?><? if (data.linkedin) { ?><a href="<?= data.linkedin ?>">LinkedIn</a><? } ?><? if (data.github) { ?><a href="<?= data.github ?>">GitHub</a><? } ?><p><?= data.todayText ?></p><?!= data.coverLetterHtml ?></body></html>';
  const converted = normalizeTemplate(html, "cover");
  expect(converted).toContain("{{data.coverLetterHtml}}");
  expect(converted).toContain("{{data.todayText}}");
  expect(converted).not.toContain("<?");
  expect(() => normalizeTemplate(html + "<? malicious() ?>", "cover")).toThrow(
    "Unsupported Apps Script logic",
  );
});

it("infers copied columns from dates and job URL values, including quoted multiline titles", async () => {
  const { parseTsv, importLogRows } = await import(
    "../../electron/features/career/tabular"
  );
  const p = profile();
  const full =
    '42\t10/23/2026\t"Senior Software Engineer, AI Transformation\n"\tOmada Health\thttps://job-boards.greenhouse.io/embed/job_app?for=omadahealth&token=7964775\t"Job overview\nRemote USA"\tAI';
  for (const offset of [0, 1, 2, 3]) {
    const copied = parseTsv(full).map((row) => row.slice(offset));
    const rows = importLogRows(p.id, copied, [], {
      inferColumns: true,
      date: "2026-10-23",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].company).toBe("Omada Health");
    expect(rows[0].stack).toBe("AI");
    expect(rows[0].description).toContain("Remote USA");
    if (offset < 3)
      expect(rows[0].title).toBe("Senior Software Engineer, AI Transformation");
  }
  const reordered = importLogRows(
    p.id,
    [
      ["URL", "Company", "Title", "Description", "Resume Type"],
      [
        "https://example.com/job",
        "Example",
        "Engineer",
        "Stored description",
        "Python",
      ],
    ],
    [],
    { inferColumns: true },
  );
  expect(reordered[0]).toMatchObject({
    title: "Engineer",
    company: "Example",
    stack: "Python",
  });
});

it("does not treat an explicitly empty eligible-stack selection as allowing every stack", async () => {
  const { jobRuleReasons } = await import("../../shared/careerRules");
  const p = profileSchema.parse({
    ...profile(),
    stacksConfigured: true,
    allowedStacks: [],
  });
  const a = applicationSchema.parse({
    ...app(p.id),
    stack: "Python",
    url: "https://example.com/job",
  });
  expect(jobRuleReasons(p, [a]).get(a.id)).toContain(
    "Resume type is not allowed",
  );
});

it("accepts saved LinkedIn pages larger than 5 MB by removing scripts before enforcing the stored-content limit", async () => {
  const { normalizeLinkedinHtml } = await import(
    "../../electron/features/career/linkedinImport"
  );
  const html =
    "<html><body><h1>Candidate profile</h1><p>Verified experience</p><script>" +
    "x".repeat(6000000) +
    "</script></body></html>";
  const cleaned = normalizeLinkedinHtml(html);
  expect(cleaned).toContain("Candidate profile");
  expect(cleaned).not.toContain("<script");
  expect(cleaned.length).toBeLessThan(10000);
});

it("explains an existing copied link using its profile, date and source row", async () => {
  const { importResultMessage } = await import("../../shared/careerImport");
  const p = profile();
  const message = importResultMessage(
    {
      imported: 0,
      skipped: 1,
      duplicates: [
        {
          profileId: p.id,
          url: "https://example.com/job",
          date: "2026-09-01",
          sheetTab: "Links - old",
          sheetRow: 12,
        },
      ],
    },
    [p],
  );
  expect(message).toContain("No new jobs added");
  expect(message).toContain("Links - old");
  expect(message).toContain("2026-09-01");
  expect(message).toContain("row 12");
});

it("keeps missing and explicitly blank Apply Status values blank", () => {
  const p = profile();
  const a = app(p.id);
  expect(a.status).toBe("");
  expect(applicationSchema.parse({ ...a, status: "  " }).status).toBe("");
  expect(
    applicationSchema.parse({ ...a, status: "site maintenance" }).status,
  ).toBe("Site maintenance");
});

it("saves and displays the final AI range unchanged even when it differs from the posted band", async () => {
  const p = profile(),
    a = app(p.id);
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
                content: JSON.stringify({
                  status: "Done",
                  data: {
                    found: true,
                    isEstimated: true,
                    isRange: true,
                    currency: "$",
                    minAnnualK: 153.4321,
                    maxAnnualK: 177.8765,
                    explanation: "Final expectation for the candidate",
                  },
                }),
              },
            },
          ],
        }),
      );
    }),
  );
  const result = await generateSalary("key", "model", p, a);
  expect(result).toMatchObject({
    min: 153432.1,
    max: 177876.5,
    source: "AI estimate",
  });
  const row = applicationRow(
    {
      ...a,
      salaryMin: result.min,
      salaryMax: result.max,
      salarySource: result.source,
    },
    0,
    p,
  );
  expect(row[7]).toBe("Est: $153,432.1 - $177,876.5");
  expect(sent.messages[0].content).toContain("final salary expectation range");
  expect(sent.messages[0].content).toContain("not a raw baseline");
  expect(sent.messages[0].content).toContain("If spread >= 100");
  expect(sent.messages[0].content).toContain("bidMin=maxK-30");
  expect(sent.messages[0].content).toContain("floor(minK/10)*10");
  expect(sent.messages[0].content).toContain("100-210 => 160-180");
  expect(sent.messages[0].content).toContain(
    "Preserve meaningful numeric precision",
  );
  expect(
    effectiveSalaryPrompt(
      "You are a salary data extractor. Extract exactly what is written.",
    ),
  ).not.toContain("Extract exactly what is written.");
});
