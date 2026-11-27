import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import {
  profileSchema,
  applicationSchema,
} from "../../shared/career";
import {
  aiInputCatalog,
  aiRequestSettings,
  buildCareerAIMessages,
  defaultDocumentResponsePrompt,
  selectedAiInputs,
} from "../../shared/careerAIRequest";
import {
  generateCareer,
  generateSalary,
} from "../../electron/features/career/poe";

afterEach(() => vi.unstubAllGlobals());
function fixture() {
  const p = profileSchema.parse({
    id: randomUUID(),
    name: "Example",
    tailoringPrompt: "",
    salaryPrompt: "",
    createdAt: 1,
    updatedAt: 1,
  });
  const a = applicationSchema.parse({
    id: randomUUID(),
    profileId: p.id,
    title: "Engineer",
    company: "Company",
    date: "2026-10-29",
    description: "Job text",
    createdAt: 1,
    updatedAt: 1,
  });
  p.aiRequests = aiRequestSettings(p);
  for (const kind of ["salary", "documents"] as const)
    Object.assign(p.aiRequests[kind], {
      inputs: ["job.title"],
      systemPrompt: undefined,
      instructions: "",
      responsePrompt: "",
      userPrompt: "Role: {{job.title}}",
    });
  return { p, a };
}
const templates = {
  resume: "<div>{{#each data.experience}}<p>{{this}}</p>{{/each}}</div>",
  cover: "<p>{{data.coverLetterBody}}</p>",
};

it.each(["documents", "salary"] as const)("limits %s inputs to job and Template fields", kind => {
  const { p, a } = fixture();
  p.summary = "Builds reliable services";
  p.templateFields = [
    { key: "tagline", value: "Platform engineer" },
    { key: "ssn", value: "Blocked private-key collision" },
  ];
  p.aiRequests![kind].inputs = [
    "profile.name", "template.name", "profile.summary", "template.tagline", "job.title",
    "profile.ssn", "template.ssn",
  ];
  p.aiRequests![kind].userPrompt =
    "{{profile.name}} / {{template.name}} / {{template.summary}} / {{template.tagline}} / {{profile.ssn}}";

  expect(aiInputCatalog(p).some(field => field.key.startsWith("profile."))).toBe(false);
  expect(aiInputCatalog(p).map(field => field.key)).not.toContain("template.ssn");
  expect(aiInputCatalog(p).map(field => field.key)).not.toContain("template.summary");
  expect(aiRequestSettings(p)[kind].inputs).toEqual([
    "template.name", "template.tagline", "job.title",
  ]);
  const inputs = selectedAiInputs(p, a, kind);
  expect(buildCareerAIMessages(p, kind, inputs, templates).at(-1)?.content)
    .toBe("Example / Example /  / Platform engineer / ");
  p.aiRequests![kind].userPrompt = "";
  expect(JSON.parse(buildCareerAIMessages(p, kind, inputs, templates).at(-1)!.content)).toEqual({
    template: { name: "Example", tagline: "Platform engineer" },
    job: { title: "Engineer" },
  });
});

it("sends no hidden instructions for either task when all system fields are cleared", async () => {
  const { p, a } = fixture();
  const fetcher = vi.fn(async (_url: unknown, init: any) => {
    const request = JSON.parse(init.body);
    const data =
      request.model === "salary"
        ? {
            found: true,
            isEstimated: false,
            isRange: true,
            currency: "USD",
            minAnnualK: 100,
            maxAnnualK: 120,
            explanation: "Posted pay",
          }
        : { experience: ["Achievement"], coverLetterBody: "Letter" };
    return new Response(
      JSON.stringify({
        choices: [
          { message: { content: JSON.stringify({ status: "Done", data }) } },
        ],
      }),
    );
  });
  vi.stubGlobal("fetch", fetcher);
  await generateSalary("key", "salary", p, a);
  await generateCareer("key", "documents", p, a, undefined, templates);
  for (const call of fetcher.mock.calls) {
    const sent = JSON.parse(call[1].body);
    expect(sent.messages).toEqual([
      { role: "user", content: "Role: Engineer" },
    ]);
  }
  const saved = profileSchema.parse(JSON.parse(JSON.stringify(p)));
  expect(aiRequestSettings(saved).documents.systemPrompt).toBe("");
  expect(aiRequestSettings(saved).salary.systemPrompt).toBe("");
});

it("uses only edited text, resolves every system field, and expands contracts only when requested", () => {
  const { p, a } = fixture();
  p.tailoringPrompt = "Main: {{job.title}}";
  p.aiRequests!.documents.instructions =
    "Extra: {{job.title}} / {{profile.name}}";
  p.aiRequests!.documents.responsePrompt =
    "Output {{request.responseJson}}\nArrays {{request.arrayFields}}";
  const inputs = selectedAiInputs(p, a, "documents");
  const messages = buildCareerAIMessages(p, "documents", inputs, templates);
  const migrated = profileSchema.parse({ ...p, aiRequests: aiRequestSettings(p) });
  expect(migrated.aiRequests?.documents).not.toHaveProperty("responsePrompt");
  expect(migrated.aiRequests?.documents).not.toHaveProperty("instructions");
  expect(buildCareerAIMessages(migrated, "documents", inputs, templates)).toEqual(messages);
  expect(messages[0].content).toMatch(
    /^Main: Engineer\n\nExtra: Engineer \/ \n\nOutput /,
  );
  expect(messages[0].content).toContain('"experience": [');
  expect(messages[0].content).toContain('Arrays ["experience"]');
  expect(messages[0].content).not.toContain("Not Valid");
  expect(messages[0].content).not.toContain("Use only supplied");
  p.aiRequests!.documents.responsePrompt = "My own response rule";
  expect(
    buildCareerAIMessages(p, "documents", inputs, templates)[0].content,
  ).toBe("Main: Engineer\n\nExtra: Engineer / \n\nMy own response rule");
});

it("makes missing legacy settings visible as defaults without restoring deliberately cleared values", () => {
  const { p } = fixture();
  delete p.aiRequests!.documents.responsePrompt;
  const settings = aiRequestSettings(p);
  expect(settings.documents.systemPrompt).toContain(
    "{{request.responseJson}}",
  );
  const defaults = aiRequestSettings({ ...p, aiRequests: undefined });
  expect(defaults.documents.systemPrompt).toBe(defaultDocumentResponsePrompt);
  expect(settings.salary.systemPrompt).toBe("");
  p.aiRequests!.salary.responsePrompt =
    "Currencies: {{request.acceptedCurrencies}}";
  p.salaryCurrencies = ["EUR", "GBP"];
  expect(buildCareerAIMessages(p, "salary", {})[0].content).toBe(
    'Currencies: ["EUR","GBP"]',
  );
  p.aiRequests!.salary.systemPrompt = "";
  expect(buildCareerAIMessages(p, "salary", {})[0].role).toBe("user");
});

it("never reinterprets values as prompt placeholders or exposes unselected private fields", () => {
  const { p, a } = fixture();
  a.title = "{{request.responseJson}} {{profile.ssn}}";
  p.tailoringPrompt = "{{job.title}} / {{profile.ssn}}";
  const inputs = selectedAiInputs(p, a, "documents");
  expect(
    buildCareerAIMessages(p, "documents", inputs, templates)[0].content,
  ).toBe("{{request.responseJson}} {{profile.ssn}} / ");
});
