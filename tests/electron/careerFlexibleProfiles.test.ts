import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import {
  applicationSchema,
  generatedSchema,
  privateSchema,
  profileSchema,
} from "../../shared/career";
import {
  configuredInfoRows,
  defaultProfileFields,
  getProfileFields,
  readConfiguredInfo,
  type ProfileField,
} from "../../shared/careerProfileFields";
import {
  aiRequestSettings,
  genericSalaryPrompt,
  renderAIRequestPrompt,
  selectedAiInputs,
} from "../../shared/careerAIRequest";
import {
  generateCareer,
  generateSalary,
} from "../../electron/features/career/poe";
import { salaryRangeLabel } from "../../shared/careerSalary";
import { profileTemplateValues } from "../../shared/careerTemplateData";
import { resumeJsonContract } from "../../shared/careerJson";
import { renderDocument } from "../../electron/features/career/documents";
import {
  commonProfileTimezones,
  normalizeProfileTimezone,
  profileTimezoneForSheet,
} from "../../shared/careerTimezones";
const profile = () =>
  profileSchema.parse({
    id: randomUUID(),
    name: "Example",
    city: "Berlin",
    country: "DE",
    firstName: "First",
    middleName: "Middle",
    lastName: "Last",
    createdAt: 1,
    updatedAt: 1,
  });
const app = (profileId: string) =>
  applicationSchema.parse({
    id: randomUUID(),
    profileId,
    title: "Engineer",
    company: "Company",
    date: "2026-10-28",
    description: "Berlin salary: EUR 70,000-90,000",
    createdAt: 1,
    updatedAt: 1,
  });
afterEach(() => vi.unstubAllGlobals());
it("fills address history locally in HTML without requiring or sending it to AI", () => {
  const p = profileSchema.parse({
      ...profile(),
      addressHistory: "First address\nSecond address <private>",
    }),
    a = app(p.id);
  const template =
    '<div style="white-space: pre-line">{{data.addressHistory}}</div><div>{{data.summary}}</div>';
  const contract = resumeJsonContract(
    template,
    "<div>{{data.coverLetterBody}}</div>",
    p,
  );
  expect(contract.fields).toEqual(["summary", "coverLetterBody"]);
  expect(contract.localKeys).toContain("addressHistory");
  const html = renderDocument(
    p,
    a,
    generatedSchema.parse({ status: "Done", data: { summary: "Summary" } }),
    "resume",
    template,
  );
  expect(html).toContain("First address\nSecond address &lt;private&gt;");
  const selection = aiRequestSettings(p);
  expect(selection.documents.inputs).not.toContain("profile.addressHistory");
  expect(selection.documents.inputs).not.toContain("template.addressHistory");
  expect(
    profileTemplateValues({
      ...p,
      templateFields: [
        { key: "addressHistory", value: "Explicit local override" },
      ],
    }).addressHistory,
  ).toBe("Explicit local override");
});
it("defaults both AI requests to four job fields and preserves saved choices", () => {
  const p = profile(),
    settings = aiRequestSettings(p);
  const defaultInputs = ["job.title", "job.company", "job.description", "job.stack"];
  for (const kind of ["salary", "documents"] as const) {
    expect(settings[kind].inputs).toEqual(defaultInputs);
  }
  p.aiRequests = {
    ...settings,
    salary: { ...settings.salary, inputs: [] },
    documents: {
      ...settings.documents,
      inputs: ["profile.email", "job.title"],
    },
  };
  expect(aiRequestSettings(p).documents.inputs).toEqual([
    "template.email",
    "job.title",
  ]);
  expect(aiRequestSettings(p).salary.inputs).toEqual([]);
});
it("sends only job data in default requests while retaining local template values", async () => {
  const p = profileSchema.parse({
      ...profile(),
      email: "local-contact@example.com",
      phone: "555-0199",
      linkedin: "https://example.com/profile",
      github: "https://example.com/code",
      tailoringPrompt: "Use supplied facts.",
    }),
    a = app(p.id);
  const reply = (data: unknown) =>
    new Response(
      JSON.stringify({
        choices: [
          { message: { content: JSON.stringify({ status: "Done", data }) } },
        ],
      }),
      { status: 200 },
    );
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      reply({ summary: "Summary", coverLetterBody: "Letter" }),
    )
    .mockResolvedValueOnce(
      reply({
        found: true,
        isEstimated: false,
        isRange: true,
        currency: "$",
        minAnnualK: 70,
        maxAnnualK: 90,
        explanation: "Posted salary.",
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  await generateCareer("key", "model", p, a, undefined, {
    resume: "{{data.summary}}",
    cover: "{{data.coverLetterBody}}",
  });
  await generateSalary("key", "model", p, a);
  for (const call of fetcher.mock.calls) {
    const body = JSON.parse(call[1].body),
      user = JSON.parse(body.messages.at(-1).content);
    expect(user).toEqual({
      job: { title: a.title, company: a.company, description: a.description, stack: a.stack },
    });
    expect(JSON.stringify(body)).not.toContain("local-contact@example.com");
  }
  expect(profileTemplateValues(p)).toMatchObject({
    email: p.email,
    phone: p.phone,
  });
});
it("keeps separate name parts local by default and exposes them to templates", () => {
  const p = profile();
  expect(
    getProfileFields(p)
      .filter((f) => ["firstName", "middleName", "lastName"].includes(f.key))
      .map((f) => f.sync),
  ).toEqual([false, false, false]);
  expect(profileTemplateValues(p)).toMatchObject({
    firstName: "First",
    middleName: "Middle",
    lastName: "Last",
  });
  const migrated = profileSchema.parse({
    ...p,
    firstName: undefined,
    templateFields: [{ key: "firstName", value: "Legacy first" }],
  });
  expect(migrated.firstName).toBe("Legacy first");
  expect(migrated.templateFields).toEqual([]);
});
it("keeps summary, experience and skills local by default and uses selectable time zones", () => {
  const fields = getProfileFields(profile());
  expect(
    fields
      .filter((f) => ["summary", "experience", "skills"].includes(f.key))
      .map((f) => f.sync),
  ).toEqual([false, false, false]);
  expect(fields.find((f) => f.key === "street")!.sheetLabel).toBe(
    "Street Address",
  );
  expect(fields.find((f) => f.key === "timezone")!.type).toBe("timezone");
  expect(profileSchema.parse({ ...profile(), timezone: "CT" }).timezone).toBe(
    "America/Chicago",
  );
  expect(profileSchema.parse({ ...profile(), timezone: "PT" }).timezone).toBe(
    "America/Los_Angeles",
  );
  expect(profileSchema.parse({ ...profile(), timezone: "CET" }).timezone).toBe(
    "Europe/Berlin",
  );
  for (const [zone] of commonProfileTimezones)
    expect(() =>
      new Intl.DateTimeFormat("en", { timeZone: zone }).format(new Date()),
    ).not.toThrow();
  const p = profileSchema.parse({
    ...profile(),
    street: "123 Example Road",
    fieldDefinitions: defaultProfileFields,
  });
  const rows = configuredInfoRows(p, privateSchema.parse({}), p, [
    ["street address:", "Old street"],
    ["Summary", "old"],
    ["Experience", "old"],
    ["Skills", "old"],
  ]);
  expect(rows.find((r) => r[0] === "Street Address")?.[1]).toBe(
    "123 Example Road",
  );
  expect(
    rows.some((r) => ["Summary", "Experience", "Skills"].includes(r[0])),
  ).toBe(false);
  expect(rows.find((r) => r[0] === "Time zone")?.[1]).toBe("PT");
  for (const [zone] of commonProfileTimezones)
    expect(normalizeProfileTimezone(profileTimezoneForSheet(zone))).toBe(zone);
  expect(profileTimezoneForSheet("America/Chicago")).toBe("CT");
  expect(profileTimezoneForSheet("Europe/Berlin")).toBe("CET");
  expect(profileTimezoneForSheet("Europe/Paris")).toBe("Europe/Paris");
  expect(profileTimezoneForSheet("")).toBe("");
  expect(
    readConfiguredInfo(p, privateSchema.parse({}), [["Time zone", "CET"]])
      .profile.timezone,
  ).toBe("Europe/Berlin");
});
it("protects built-in identity fields while allowing their sync setting and order to change", () => {
  const p = profileSchema.parse({
    ...profile(),
    fieldDefinitions: [
      {
        ...defaultProfileFields.find((f) => f.key === "dob")!,
        type: "text",
        label: "Changed birthday",
        sync: false,
        sheetLabel: "Raw birthday",
      },
      {
        ...defaultProfileFields.find((f) => f.key === "ssn")!,
        type: "text",
        private: false,
        label: "Full ID",
        sheetLabel: "Full ID",
      },
    ],
  });
  const fields = getProfileFields(p),
    dob = fields.find((f) => f.key === "dob")!,
    ssn = fields.find((f) => f.key === "ssn")!;
  expect(dob).toMatchObject({
    type: "date",
    label: "Date of birth",
    sheetLabel: "Dob",
    sync: false,
    private: true,
  });
  expect(ssn).toMatchObject({
    type: "password",
    label: "SSN",
    sheetLabel: "SSN",
    private: true,
  });
  expect(fields.some((f) => f.key === "name")).toBe(true);
  expect(
    fields
      .filter((f) => f.tab === "Identity")
      .slice(0, 2)
      .map((f) => f.key),
  ).toEqual(["dob", "ssn"]);
});
it("builds ordered managed Info rows, removes disabled fields and retains unrelated data", () => {
  const previous = profile(),
    secret = privateSchema.parse({ ssn: "123456789", dob: "1990-05-12" });
  const fields = defaultProfileFields.map((f) => ({
    ...f,
    sync: ["dob", "firstName"].includes(f.key),
  }));
  const custom: ProfileField = {
    key: "workAuthorization",
    hidden: false,
    label: "Work authorization",
    sheetLabel: "EU work rights",
    source: "custom",
    tab: "Contact",
    type: "checkbox",
    private: false,
    sync: true,
    options: [],
    aliases: [],
  };
  const p = profileSchema.parse({
    ...previous,
    fieldDefinitions: [...fields, custom],
    extraFields: { workAuthorization: true },
  });
  const rows = configuredInfoRows(p, secret, previous, [
    ["", ""],
    ["Name", "Old"],
    ["Preferred Name", "Old"],
    ["Unrelated", "Keep this"],
    ["SSN", "6789"],
  ]);
  expect(rows).toEqual([
    ["", ""],
    ["First name", "First"],
    ["EU work rights", "true"],
    ["Dob", "05/12"],
    ["Unrelated", "Keep this"],
  ]);
  const changed = readConfiguredInfo(p, secret, [
    ["Name", "Should not replace"],
    ["First name", "New"],
    ["EU work rights", "false"],
    ["Dob", "06/13"],
  ]);
  expect(changed.profile.name).toBe(previous.name);
  expect(changed.profile.firstName).toBe("New");
  expect(changed.profile.extraFields.workAuthorization).toBe(false);
  expect(changed.secret.dob).toBe("1990-06-13");
  const duplicate = readConfiguredInfo(p, secret, [
    ["First name", "Earlier"],
    ["First name:", "Latest"],
  ]);
  expect(duplicate.profile.firstName).toBe("Latest");
});
it("sends only selected inputs and interpolates no unselected or private values", () => {
  const p = profile(),
    a = app(p.id),
    settings = aiRequestSettings(p);
  p.aiRequests = {
    ...settings,
    documents: {
      ...settings.documents,
      inputs: ["profile.firstName", "job.title"],
    },
  };
  const inputs = selectedAiInputs(p, a, "documents");
  expect(inputs).toEqual({
    template: { firstName: "First" },
    job: { title: "Engineer" },
  });
  expect(
    renderAIRequestPrompt(
      "{{template.firstName}} {{job.title}} {{template.ssn}} {{job.description}}",
      inputs,
    ),
  ).toBe("First Engineer  ");
  p.aiRequests.documents.inputs.push("profile.ssn", "template.emailPassword");
  expect(selectedAiInputs(p, a, "documents")).toEqual(inputs);
});
it("supports EUR salary generation with custom messages and no hidden US calculations", async () => {
  const p = profile(),
    a = app(p.id),
    settings = aiRequestSettings(p);
  p.salaryCurrencies = ["EUR"];
  p.salaryPrompt = genericSalaryPrompt;
  p.aiRequests = {
    ...settings,
    salary: {
      ...settings.salary,
      inputs: ["job.title", "job.description"],
      userPrompt: "Role: {{job.title}}\nPosting: {{job.description}}",
      maxTokens: 1800,
    },
  };
  const fetcher = vi.fn(
    async () =>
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
                    currency: "EUR",
                    minAnnualK: 70,
                    maxAnnualK: 90,
                    explanation: "Applicable Berlin base salary.",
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
  const result = await generateSalary("key", "model", p, a);
  expect(result).toMatchObject({ min: 70000, max: 90000, currency: "EUR" });
  const sent = JSON.parse((fetcher.mock.calls[0] as any)[1].body);
  expect(sent.messages[1].content).toBe(
    "Role: Engineer\nPosting: Berlin salary: EUR 70,000-90,000",
  );
  expect(sent.messages[0].content).not.toMatch(/Only USD|spread >= 100|bidMin/);
  expect(sent.max_tokens).toBe(1800);
  expect(
    salaryRangeLabel({
      ...a,
      salaryMin: result.min,
      salaryMax: result.max,
      salaryCurrency: result.currency!,
      salarySource: result.source,
    }),
  ).toBe("JD: \u20ac70k - \u20ac90k");
});
it("applies document input selection and preserves the selected template response contract", async () => {
  const p = profile(),
    a = app(p.id),
    settings = aiRequestSettings(p);
  p.tailoringPrompt =
    "Write for {{job.title}}. Excluded JD: {{job.description}}";
  p.aiRequests = {
    ...settings,
    documents: {
      ...settings.documents,
      inputs: ["job.title", "profile.firstName"],
      systemPrompt: "Use concise German text. Follow {{request.responseJson}}.",
    },
  };
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  status: "Done",
                  data: {
                    summary: "Kurzprofil",
                    coverLetterBody: "Anschreiben",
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
  const result = await generateCareer("key", "model", p, a, undefined, {
    resume: "<p>{{data.summary}}</p>",
    cover: "<div>{{data.coverLetterBody}}</div>",
  });
  expect(result.data!.summary).toBe("Kurzprofil");
  const sent = JSON.parse((fetcher.mock.calls[0] as any)[1].body);
  expect(sent.messages[0].content).toContain(
    "Write for Engineer. Excluded JD: ",
  );
  expect(sent.messages[0].content).toContain("Use concise German text.");
  expect(JSON.parse(sent.messages[1].content)).toEqual({
    job: { title: "Engineer" },
    template: { firstName: "First" },
  });
  expect(JSON.stringify(sent)).not.toContain(a.description);
});

it("persists hidden fields while limiting AI inputs to fields listed in Template fields", () => {
  const original = profileSchema.parse({ ...profile(), phone: "555-0123", extraFields: { customInfo: "Saved custom value" }, fieldDefinitions: [
    ...defaultProfileFields.map(f => ({ ...f, hidden: f.key === "phone" })),
    { key: "customInfo", label: "Custom info", tab: "Contact", source: "custom", type: "text", hidden: true, sync: true, sheetLabel: "Custom Info" },
  ] });
  const p = profileSchema.parse(JSON.parse(JSON.stringify(original)));
  const fields = getProfileFields(p);
  expect(fields.find(f => f.key === "phone")).toMatchObject({ hidden: true, sync: true, type: "text" });
  expect(fields.filter(f => !f.hidden).some(f => f.key === "customInfo")).toBe(false);
  const rows = configuredInfoRows(p, privateSchema.parse({}), p, []);
  expect(rows).toContainEqual(["Phone", "555-0123"]);
  expect(rows).toContainEqual(["Custom Info", "Saved custom value"]);
  p.aiRequests = aiRequestSettings(p);
  p.aiRequests.documents.inputs = ["profile.phone", "profile.customInfo"];
  expect(selectedAiInputs(p, app(p.id), "documents").template).toEqual({ phone: "555-0123" });
  p.templateFields = [{ key: "customInfo", value: "Explicit template value" }];
  expect(selectedAiInputs(p, app(p.id), "documents").template).toEqual({
    phone: "555-0123", customInfo: "Explicit template value",
  });
  expect(getProfileFields(profile()).every(f => !f.hidden)).toBe(true);
});


it("defaults new and legacy profiles to US Citizen and East Asian with detailed ethnicity choices and Info sync enabled", () => {
  for(const raw of [{}, {ethnicity:undefined,citizenship:undefined}, {ethnicity:"Asian",citizenship:"Citizen"}, {ethnicity:"",citizenship:"Ctizen"}, {ethnicity:" asian ",citizenship:""}]) {
    const p=profileSchema.parse({...profile(),...raw});
    expect(p.ethnicity).toBe("East Asian");
    expect(p.citizenship).toBe("US Citizen");
    const fields=getProfileFields(p);
    expect(fields.find(f=>f.key==="citizenship")).toMatchObject({tab:"Identity",type:"text",sync:true,sheetLabel:"Work Authorization"});
    expect(fields.find(f=>f.key==="ethnicity")?.options).toEqual(expect.arrayContaining(["East Asian","South Asian","Southeast Asian","Central Asian","West Asian"]));
    const rows=configuredInfoRows(p,privateSchema.parse({}),p,[]);
    expect(rows).toContainEqual(["Work Authorization","US Citizen"]);
    expect(readConfiguredInfo(p,privateSchema.parse({}),[["Citizenship:","Ctizen"]]).profile.citizenship).toBe("US Citizen");
    expect(readConfiguredInfo(p,privateSchema.parse({}),[["Work Authorization:","Permanent resident"]]).profile.citizenship).toBe("Permanent resident");
    expect(rows).toContainEqual(["Ethnicity","East Asian"]);
  }
});
it("preserves specific citizenship and ethnicity choices, and respects per-field sync settings", () => {
  const p=profileSchema.parse({...profile(),citizenship:"Permanent resident",ethnicity:"South Asian",fieldDefinitions:defaultProfileFields.map(f=>({...f,sync:!["citizenship","ethnicity"].includes(f.key)&&f.sync}))});
  expect(p.citizenship).toBe("Permanent resident");
  expect(p.ethnicity).toBe("South Asian");
  const rows=configuredInfoRows(p,privateSchema.parse({}),p,[]);
  expect(rows.some(row=>["Work Authorization","Ethnicity"].includes(row[0]))).toBe(false);
  expect(profileTemplateValues(p)).toMatchObject({citizenship:"Permanent resident"});
  expect(aiRequestSettings(p).documents.inputs).not.toContain("profile.citizenship");
});
it("migrates an existing custom citizenship field without duplicate keys or losing its saved value and sync choice", () => {
  const p=profileSchema.parse({...profile(),citizenship:undefined,extraFields:{citizenship:"Permanent resident"},fieldDefinitions:[...defaultProfileFields.filter(f=>f.key!=="citizenship"),{key:"citizenship",label:"My citizenship",tab:"Identity",type:"text",source:"custom",sync:false,sheetLabel:"Work Authorization"}]});
  expect(p.citizenship).toBe("Permanent resident");
  expect(p.extraFields.citizenship).toBeUndefined();
  expect(getProfileFields(p).filter(f=>f.key==="citizenship")).toHaveLength(1);
  expect(getProfileFields(p).find(f=>f.key==="citizenship")).toMatchObject({source:"profile",sync:false});
});


it("places Work Authorization immediately before MVR for new and existing profiles while keeping later manual reordering", () => {
  const legacyFields=defaultProfileFields.filter(f=>f.key!=="citizenship");
  legacyFields.splice(legacyFields.findIndex(f=>f.key==="ethnicity"),0,defaultProfileFields.find(f=>f.key==="citizenship")!);
  const legacy=profileSchema.parse({...profile(),profileLayoutVersion:undefined,fieldDefinitions:legacyFields});
  for(const p of [profile(),legacy]) {
    const fields=getProfileFields(p), mvr=fields.findIndex(f=>f.key==="mvr");
    expect(fields[mvr-1].key).toBe("citizenship");
  }
  const edited=getProfileFields(legacy);
  const citizen=edited.splice(edited.findIndex(f=>f.key==="citizenship"),1)[0];
  edited.splice(edited.findIndex(f=>f.key==="ethnicity"),0,citizen);
  const saved=profileSchema.parse({...legacy,fieldDefinitions:edited});
  expect(getProfileFields(saved).findIndex(f=>f.key==="citizenship")).toBeLessThan(getProfileFields(saved).findIndex(f=>f.key==="ethnicity"));
});
it("defaults identity answers and migrates legacy Sex sync while preserving later sync choices", () => {
  const legacyFields = defaultProfileFields
    .filter(f => !["transgender", "sexualOrientation", "veteranStatus"].includes(f.key))
    .map(f => f.key === "sex" ? { ...f, sync: false, sheetLabel: "" } : f);
  const p = profileSchema.parse({ ...profile(), identitySyncVersion: undefined, fieldDefinitions: legacyFields, sex: "Female" });
  expect(p).toMatchObject({ transgender: "No", sexualOrientation: "Heterosexual / Straight", veteranStatus: "Not a veteran", sex: "Female" });
  const rows = configuredInfoRows(p, privateSchema.parse({}), p, []);
  expect(rows).toEqual(expect.arrayContaining([
    ["Sex", "Female"], ["Transgender", "No"], ["Sexual orientation", "Heterosexual / Straight"], ["Veteran status", "Not a veteran"],
  ]));
  const saved = profileSchema.parse({ ...p, transgender: "Yes", sexualOrientation: "Bisexual", veteranStatus: "Veteran", fieldDefinitions: getProfileFields(p).map(f => ({ ...f, sync: f.key === "sex" ? false : f.sync })) });
  expect(saved).toMatchObject({ transgender: "Yes", sexualOrientation: "Bisexual", veteranStatus: "Veteran" });
  expect(getProfileFields(saved).find(f => f.key === "sex")?.sync).toBe(false);
  expect(readConfiguredInfo(p, privateSchema.parse({}), [["Sex:", "Other"], ["Transgender", "Yes"], ["Sexual orientation", "Bisexual"], ["Veteran:", "Veteran"]]).profile)
    .toMatchObject({ sex: "Other", transgender: "Yes", sexualOrientation: "Bisexual", veteranStatus: "Veteran" });
});

it("adds County to existing address layouts with Info syncing enabled and preserves its value through sheet import", () => {
  const p=profileSchema.parse({...profile(),county:"San Mateo County",fieldDefinitions:defaultProfileFields.filter(f=>f.key!=="county")});
  const fields=getProfileFields(p),county=fields.find(f=>f.key==="county")!;
  expect(county).toMatchObject({tab:"Contact",type:"text",sheetLabel:"County",sync:true});
  expect(fields.indexOf(county)).toBeLessThan(fields.findIndex(f=>f.key==="state"));
  expect(configuredInfoRows(p,privateSchema.parse({}),p,[])).toContainEqual(["County","San Mateo County"]);
  expect(readConfiguredInfo(p,privateSchema.parse({}),[["County:","Cook County"]]).profile.county).toBe("Cook County");
  expect(profileTemplateValues(p).county).toBe("San Mateo County");
  const legacy=profileSchema.parse({...profile(),county:undefined,extraFields:{county:"Cook County"},fieldDefinitions:[...defaultProfileFields.filter(f=>f.key!=="county"),{key:"county",label:"County",tab:"Contact",type:"text",source:"custom",sync:true,sheetLabel:"County"}]});
  expect(legacy.county).toBe("Cook County");
  expect(getProfileFields(legacy).filter(f=>f.key==="county")).toHaveLength(1);
});

it("syncs Country and the default Disability answer for new and existing profiles", () => {
  const legacyFields = defaultProfileFields
    .filter(f => f.key !== "disability")
    .map(f => f.key === "country" ? { ...f, sync: false, sheetLabel: "" } : f);
  const secret = privateSchema.parse({});
  for (const fieldDefinitions of [undefined, legacyFields]) {
    const p = profileSchema.parse({ ...profile(), country: "CA", fieldDefinitions });
    expect(p.disability).toBe("No");
    const fields = getProfileFields(p);
    expect(fields.find(f => f.key === "country")).toMatchObject({ sync: true, sheetLabel: "Country" });
    expect(fields.find(f => f.key === "disability")).toMatchObject({
      tab: "Identity", type: "select", sync: true, options: ["No", "Yes", "Prefer not to say"],
    });
    expect(configuredInfoRows(p, secret, p, [])).toEqual(expect.arrayContaining([
      ["Country", "CA"], ["Disability", "No"],
    ]));

    const edited = profileSchema.parse({
      ...p,
      disability: "Yes",
      fieldDefinitions: fields.map(f =>
        ["country", "disability"].includes(f.key) ? { ...f, sync: false } : f),
    });
    expect(edited.disability).toBe("Yes");
    expect(configuredInfoRows(edited, secret, p, []).some(
      ([label]) => label === "Country" || label === "Disability",
    )).toBe(false);
  }
});
