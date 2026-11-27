import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import {
  profileSchema,
  applicationSchema,
  privateSchema,
} from "../../shared/career";
import {
  aiInputCatalog,
  aiRequestSettings,
  buildCareerAIMessages,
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

it.each(["documents", "salary"] as const)("merges %s inputs without breaking older placeholders", kind => {
  const { p, a } = fixture();
  p.summary = "Builds reliable services";
  p.templateFields = [{ key: "tagline", value: "Platform engineer" }];
  p.aiRequests![kind].inputs = [
    "profile.name", "template.name", "profile.summary", "template.tagline", "job.title",
  ];
  p.aiRequests![kind].userPrompt =
    "{{profile.name}} / {{template.name}} / {{template.summary}} / {{template.tagline}} / {{profile.ssn}}";

  expect(aiInputCatalog(p).some(field => field.key.startsWith("profile."))).toBe(false);
  expect(aiInputCatalog(p).find(field => field.key === "template.ssn")?.private).toBe(true);
  expect(aiRequestSettings(p)[kind].inputs).toEqual([
    "template.name", "template.summary", "template.tagline", "job.title",
  ]);
  const inputs = selectedAiInputs(p, a, kind, privateSchema.parse({ ssn: "123456789" }));
  expect(buildCareerAIMessages(p, kind, inputs, templates).at(-1)?.content)
    .toBe("Example / Example / Builds reliable services / Platform engineer / ");
  p.aiRequests![kind].userPrompt = "";
  expect(JSON.parse(buildCareerAIMessages(p, kind, inputs, templates).at(-1)!.content)).toEqual({
    template: { name: "Example", summary: "Builds reliable services", tagline: "Platform engineer" },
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
  expect(aiRequestSettings(saved).documents.responsePrompt).toBe("");
  expect(aiRequestSettings(saved).salary.instructions).toBe("");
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
  expect(settings.documents.responsePrompt).toContain(
    "{{request.responseJson}}",
  );
  expect(settings.salary.responsePrompt).toBe("");
  p.aiRequests!.salary.responsePrompt =
    "Currencies: {{request.acceptedCurrencies}}";
  p.salaryCurrencies = ["EUR", "GBP"];
  expect(buildCareerAIMessages(p, "salary", {})[0].content).toBe(
    'Currencies: ["EUR","GBP"]',
  );
});

it("never reinterprets values as prompt placeholders or exposes unselected private fields", () => {
  const { p, a } = fixture();
  a.title = "{{request.responseJson}} {{profile.ssn}}";
  p.tailoringPrompt = "{{job.title}} / {{profile.ssn}}";
  const inputs = selectedAiInputs(
    p,
    a,
    "documents",
    privateSchema.parse({ ssn: "123456789" }),
  );
  expect(
    buildCareerAIMessages(p, "documents", inputs, templates)[0].content,
  ).toBe("{{request.responseJson}} {{profile.ssn}} / ");
});
