const importedTemplates = {
  resume: "<html><body>{{content}}</body></html>",
  cover: "<html><body>{{coverLetterBody}}</body></html>",
};
import { it, expect, vi, afterEach } from "vitest";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { registerCareer } from "../../electron/features/career/register";
import { registerCareerBatch } from "../../electron/features/career/batch";
import {
  profileSchema,
  applicationSchema,
  documentSchema,
  normalizeGenerationStatus,
} from "../../shared/career";
import {
  CareerNotValidError,
  CareerModelOutputError,
  requireAiStatus,
  canRetryGeneration,
} from "../../electron/features/career/generationControl";
import {
  apiJson,
  generateCareer,
  generateSalary,
} from "../../electron/features/career/poe";
import { CareerSheetIdentityError } from "../../electron/features/career/nativeSheets";
import { birthdayForSheet } from "../../shared/careerIdentity";
afterEach(() => vi.unstubAllGlobals());
const salaryResult = { salaryText: "120k" };
const documentLinks = { resumeUrl: "https://example.com/resume", coverUrl: "https://example.com/cover" };
function fixture(count = 1) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-outcomes-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  const profile = repo.saveProfile(
    profileSchema.parse({
      id: randomUUID(),
      name: "Example",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const apps = Array.from({ length: count }, (_, i) =>
    repo.saveApplication(
      applicationSchema.parse({
        id: randomUUID(),
        profileId: profile.id,
        title: "Role " + i,
        company: "Company " + i,
        url: "https://example.com/" + i,
        description: "Verified job text " + i,
        date: "2026-10-26",
        createdAt: 1,
        updatedAt: 1,
      }),
    ),
  );
  const handlers = new Map<string, Function>();
  return {
    repo,
    profile,
    apps,
    handlers,
    close() {
      db.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
it("scores a saved resume with the configured AI and keeps the last valid assessment in the application table", async () => {
  const f=fixture();
  try {
    const app=f.apps[0];
    const document=f.repo.saveDocument(documentSchema.parse({
      id:randomUUID(),profileId:f.profile.id,applicationId:app.id,createdAt:1,model:"ollama:fixture",
      result:{},resumeHtml:"<style>body { color: red }</style><p>Built fault-tolerant services.</p>",coverHtml:"",
    }));
    const result={score:87,summary:"Strong systems experience.",strengths:["Fault tolerance"],gaps:["No leadership examples"],recommendations:["Add a verified example"]};
    const fetcher=vi.fn(async (_url:string,_options:RequestInit)=>Response.json({message:{content:JSON.stringify(result)}}));
    vi.stubGlobal("fetch",fetcher);
    registerCareer((channel,handler)=>f.handlers.set(channel,handler),f.repo.db,()=>null as any);
    const assess=f.handlers.get("career:ats")!;
    expect(assess(f.profile.id,document.id)).toBeNull();
    await expect(assess(f.profile.id,document.id,true)).resolves.toMatchObject(result);
    const request=JSON.parse(String(fetcher.mock.calls[0][1].body));
    expect(request.model).toBe("fixture");
    expect(JSON.parse(request.messages[1].content)).toEqual({resume:"Built fault-tolerant services.",jobDescription:app.description});
    expect(f.handlers.get("career:generated-documents")!(f.profile.id,[app.id])).toMatchObject([{atsScore:87}]);
    f.repo.db.setSettings({atsModel:"ollama:phi4-mini"});
    result.score=91;
    await expect(assess(f.profile.id,document.id,true)).resolves.toMatchObject({score:91,model:"ollama:phi4-mini"});
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body)).model).toBe("phi4-mini");
    result.score=101;
    await expect(assess(f.profile.id,document.id,true)).rejects.toThrow("invalid ATS assessment");
    expect(assess(f.profile.id,document.id)).toMatchObject({score:91});
  } finally {
    f.close();
  }
});

it("only queues ATS evaluation when requested and waits for newly generated resumes", async () => {
  const f=fixture(2);
  try {
    const [existing,newJob]=f.apps;
    f.repo.saveApplication({...existing,resumeUrl:"https://example.com/resume",coverUrl:"https://example.com/cover",salaryMin:1});
    const completed=new Set([existing.id]);
    const assess=vi.fn(async (_id:string,key:string)=>{expect(completed.has(key)).toBe(true);});
    const batch=registerCareerBatch((channel,handler)=>f.handlers.set(channel,handler),f.repo,()=>null as any,{
      unlocked:()=>{},
      locked:async (_id,fn)=>fn(),
      generate:async (_id,key)=>{completed.add(key);return {};},
      salary:async ()=>{},
      sync:async ()=>{},
      hasAtsCandidate:(_id,key)=>completed.has(key),
      evaluateAts:assess,
    });
    const start=f.handlers.get("career:batch:start")!;
    start("workflow",[f.profile.id],[newJob.id]);
    await vi.waitFor(()=>expect(batch.running()).toBe(false));
    expect(assess).not.toHaveBeenCalled();
    completed.delete(newJob.id);
    start("workflow",[f.profile.id],[existing.id,newJob.id],{evaluateAts:true,onlyMissingOrFailed:true});
    await vi.waitFor(()=>expect(batch.running()).toBe(false));
    expect(assess.mock.calls.map(([,key])=>key).sort()).toEqual([existing.id,newJob.id].sort());
  } finally {
    f.close();
  }
});
it("requires an AI outcome and distinguishes permanent mismatch from retryable generation failure", () => {
  expect(() => requireAiStatus({ status: "Done" })).not.toThrow();
  expect(() =>
    requireAiStatus({ status: "Not Valid", reason: "Wrong profile" }),
  ).toThrow(CareerNotValidError);
  expect(() =>
    requireAiStatus({ status: "Failed", reason: "Temporary output failure" }),
  ).toThrow(CareerModelOutputError);
  expect(() => requireAiStatus({ summary: "Missing status" })).toThrow(
    CareerModelOutputError,
  );
  expect(canRetryGeneration(new CareerNotValidError())).toBe(false);
  expect(
    canRetryGeneration(new CareerNotValidError("HTTP 503 in posting text")),
  ).toBe(false);
  expect(canRetryGeneration(new CareerModelOutputError())).toBe(true);
  expect(normalizeGenerationStatus("DONE")).toBe("Done");
  expect(normalizeGenerationStatus("Error")).toBe("Failed");
  expect(normalizeGenerationStatus("")).toBe("Ready");
  expect(birthdayForSheet("1990-09-11", "full")).toBe("1990-09-11");
  expect(birthdayForSheet("1990-09-11", "month-day")).toBe("09/11");
});
it("handles Not Valid and retries incomplete document or salary JSON", async () => {
  const f = fixture();
  try {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "Not Valid",
                    reason: "Profile does not fit",
                  }),
                },
              },
            ],
          }),
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      generateCareer(
        "key",
        "model",
        f.profile,
        f.apps[0],
        undefined,
        importedTemplates,
      ),
    ).rejects.toBeInstanceOf(CareerNotValidError);
    await expect(
      generateSalary("key", "model", f.profile, f.apps[0]),
    ).rejects.toBeInstanceOf(CareerNotValidError);
    fetcher.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "Done",
                    data: {},
                  }),
                },
              },
            ],
          }),
        ),
    );
    await expect(
      generateCareer(
        "key",
        "model",
        f.profile,
        f.apps[0],
        undefined,
        importedTemplates,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_JSON" });
    await expect(
      generateSalary("key", "model", f.profile, f.apps[0]),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_JSON" });
  } finally {
    f.close();
  }
});
it("never retries Not Valid, cancels its parallel task, retries Failed, and removes invalid jobs in the full workflow", async () => {
  const f = fixture(4);
  try {
    f.repo.saveApplication({ ...f.apps[0], processingStatus: "Not Valid" });
    const attempts = new Map<string, number>();
    const generate = vi.fn(async (_p: string, id: string) => {
      attempts.set(id, (attempts.get(id) || 0) + 1);
      if (id === f.apps[1].id)
        throw new CareerNotValidError("Not eligible for this profile");
      if (id === f.apps[2].id && attempts.get(id) === 1)
        throw new CareerModelOutputError("Temporary model failure");
      f.repo.saveApplication({ ...f.repo.application(_p, id), ...documentLinks });
      return {};
    });
    const salary = vi.fn(
      async (_p: string, id: string, signal?: AbortSignal) => {
        if (id === f.apps[1].id)
          await new Promise<void>((_resolve, reject) => {
            if (signal!.aborted) reject(signal!.reason);
            else
              signal!.addEventListener("abort", () => reject(signal!.reason), {
                once: true,
              });
          });
        f.repo.saveApplication({ ...f.repo.application(_p, id), ...salaryResult });
      },
    );
    const removed: string[] = [];
    registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        generate,
        salary,
        sync: async () => {},
        syncDate: async () => {},
        remove: async (id, keys) => {
          removed.push(...keys);
          f.repo.deleteApplications(id, keys);
          return keys.length;
        },
        generationStatuses: async () => {},
        reconcile: async (id, key) => f.repo.application(id, key),
      },
    );
    f.handlers.get("career:batch:start")!(
      "workflow",
      [f.profile.id],
      undefined,
      { date: "2026-10-26", allForDate: true },
    );
    await vi.waitFor(
      () =>
        expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
      { timeout: 4000 },
    );
    expect(new Set(removed)).toEqual(new Set([f.apps[0].id, f.apps[1].id]));
    expect(attempts.get(f.apps[0].id)).toBeUndefined();
    expect(attempts.get(f.apps[1].id)).toBe(1);
    expect(attempts.get(f.apps[2].id)).toBe(2);
    expect(
      f.repo.applications(f.profile.id).map((a) => a.processingStatus),
    ).toEqual(["Done", "Done"]);
    expect(f.repo.application(f.profile.id, f.apps[2].id).description).toBe(
      f.apps[2].description,
    );
    const tasks = f.handlers.get("career:batch:snapshot")!().tasks;
    expect(
      tasks
        .filter((t: any) => t.applicationId === f.apps[1].id)
        .every((t: any) => t.state === "Not Valid"),
    ).toBe(true);
    expect(() =>
      f.handlers.get("career:batch:start")!("retry", [f.profile.id]),
    ).toThrow("No failed jobs selected");
  } finally {
    f.close();
  }
});
it("uses Pending only for queued jobs and Processing for active jobs, then coalesces final status writes", async () => {
  const f = fixture(51);
  try {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const statuses = vi.fn(async (id: string, apps: typeof f.apps) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      for (const app of apps)
        f.repo.saveApplication({
          ...f.repo.application(id, app.id),
          processingStatus: app.processingStatus,
        });
    });
    for (const app of f.apps) f.repo.saveApplication({ ...app, ...documentLinks });
    registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        generate: async () => ({}),
        salary: async (id, key) => {
          await gate;
          f.repo.saveApplication({ ...f.repo.application(id, key), ...salaryResult });
        },
        sync: async () => {},
        generationStatuses: statuses,
      },
    );
    f.handlers.get("career:batch:start")!("salary", [f.profile.id]);
    await vi.waitFor(() =>
      expect(
        f.repo
          .applications(f.profile.id)
          .filter((a) => a.processingStatus === "Processing"),
      ).toHaveLength(30),
    );
    expect(
      f.repo
        .applications(f.profile.id)
        .filter((a) => a.processingStatus === "Pending"),
    ).toHaveLength(21);
    await vi.waitFor(() => expect(statuses).toHaveBeenCalledTimes(1));
    expect(statuses.mock.calls[0][1].filter(a => a.processingStatus === "Processing")).toHaveLength(30);
    expect(statuses.mock.calls[0][1].filter(a => a.processingStatus === "Pending")).toHaveLength(21);
    release();
    await vi.waitFor(() =>
      expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
      { timeout: 5000 },
    );
    expect(
      f.repo
        .applications(f.profile.id)
        .every((a) => a.processingStatus === "Done"),
    ).toBe(true);
    expect(statuses.mock.calls.some(([, apps]) => apps.some(a => a.processingStatus === "Processing"))).toBe(true);
    expect(statuses.mock.calls.filter(([, apps]) => apps.every(a => a.processingStatus === "Done"))).toHaveLength(1);
  } finally {
    f.close();
  }
});

for (const invalidAction of ["salary", "tailor"] as const)
  it(`keeps Not Valid terminal when ${invalidAction} rejects a job but its parallel task completes after cancellation`, async () => {
    const f = fixture();
    let release!: () => void;
    const late = new Promise<void>((resolve) => (release = resolve));
    const states: string[] = [];
    try {
      let started = 0;
      const operation = (action: string) => async () => {
        started++;
        await vi.waitFor(() => expect(started).toBe(2));
        if (action === invalidAction)
          throw new CareerNotValidError("Ineligible job");
        await late;
        return {};
      };
      registerCareerBatch(
        (name, fn) => f.handlers.set(name, fn),
        f.repo,
        () => null as any,
        {
          unlocked: () => {},
          locked: async (_id, fn) => fn(),
          generate: operation("tailor"),
          salary: operation("salary"),
          sync: async () => {},
          generationStatuses: async (_id, apps) => {
            states.push(...apps.map((a) => a.processingStatus));
          },
        },
      );
      f.handlers.get("career:batch:start")!(
        "salary",
        [f.profile.id],
        [f.apps[0].id],
      );
      f.handlers.get("career:batch:start")!(
        "tailor",
        [f.profile.id],
        [f.apps[0].id],
      );
      await vi.waitFor(() =>
        expect(
          f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
        ).toBe("Not Valid"),
      );
      release();
      await vi.waitFor(() =>
        expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
      );
      expect(
        f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
      ).toBe("Not Valid");
      expect(
        f.handlers.get("career:batch:snapshot")!().tasks.every(
          (t: any) => t.state === "Not Valid",
        ),
      ).toBe(true);
      const first = states.indexOf("Not Valid");
      expect(first).toBeGreaterThanOrEqual(0);
      expect(states.slice(first).every((s) => s === "Not Valid")).toBe(true);
    } finally {
      release?.();
      f.close();
    }
  });
it("skips already invalid jobs and resets the job-wide invalid latch when either generation result is cleared", async () => {
  const f = fixture();
  let invalid = true;
  try {
    const salary = vi.fn(async (id: string, key: string) => {
      if (invalid) throw new CareerNotValidError("EUR-only posting");
      f.repo.saveApplication({ ...f.repo.application(id, key), ...salaryResult });
    });
    const batch = registerCareerBatch(
      (name, fn) => f.handlers.set(name, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        generate: async () => ({}),
        salary,
        sync: async () => {},
        generationStatuses: async () => {},
      },
    );
    f.handlers.get("career:batch:start")!(
      "salary",
      [f.profile.id],
      [f.apps[0].id],
    );
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
    ).toBe("Not Valid");
    expect(() =>
      f.handlers.get("career:batch:start")!(
        "salary",
        [f.profile.id],
        [f.apps[0].id],
      ),
    ).toThrow();
    expect(salary).toHaveBeenCalledTimes(1);
    await batch.flushStatuses();
    batch.clearTasks(f.profile.id, [f.apps[0].id], "documents");
    f.repo.saveApplication({
      ...f.repo.application(f.profile.id, f.apps[0].id),
      processingStatus: "Ready",
      error: "",
    });
    await batch.flushStatuses();
    expect(f.handlers.get("career:batch:snapshot")!().tasks).toHaveLength(0);
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
    ).toBe("Ready");
    invalid = false;
    f.handlers.get("career:batch:start")!(
      "salary",
      [f.profile.id],
      [f.apps[0].id],
    );
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(f.repo.application(f.profile.id, f.apps[0].id)).toMatchObject({
      processingStatus: "Ready", ...salaryResult,
    });
  } finally {
    f.close();
  }
});
it("marks an unexpected non-USD Done salary response as terminal Not Valid rather than a retryable failure", async () => {
  const f = fixture();
  try {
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
                      data: { currency: "EUR" },
                    }),
                  },
                },
              ],
            }),
          ),
      ),
    );
    await expect(
      generateSalary("key", "model", f.profile, f.apps[0]),
    ).rejects.toBeInstanceOf(CareerNotValidError);
  } finally {
    f.close();
  }
});

it("accepts one complete fenced salary result surrounded by provider prose and source links", async () => {
  const f = fixture();
  try {
    const json = {
      status: "Done",
      data: {
        found: true,
        isEstimated: false,
        isRange: true,
        currency: "$",
        minAnnualK: 110,
        maxAnnualK: 140,
        explanation: "Posted baseline 110-130; branch 5 gives 110-140.",
      },
    };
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
                    "Calculation narrative.\n```json\n" +
                    JSON.stringify(json) +
                    "\n```\nLearn more: <https://example.com/salary>",
                },
                finish_reason: "stop",
              },
            ],
          }),
        );
      }),
    );
    const result = await generateSalary("key", "model", f.profile, f.apps[0]);
    expect(result).toMatchObject({
      min: 110000,
      max: 140000,
      source: "Job description",
    });
    expect(sent.temperature).toBe(0);
    expect(sent.messages[0].content).toContain(
      "Do not browse or claim external research.",
    );
    expect(sent.messages[0].content).toContain(
      "Return exactly ONE valid raw JSON object",
    );
  } finally {
    f.close();
  }
});

it("rejects ambiguous, incomplete and token-truncated salary replies as recoverable model errors", async () => {
  const f = fixture();
  try {
    const good = JSON.stringify({
      status: "Done",
      data: {
        found: true,
        isEstimated: false,
        isRange: true,
        currency: "$",
        minAnnualK: 110,
        maxAnnualK: 140,
        explanation: "Calculation",
      },
    });
    for (const [content, finish_reason] of [
      ["```json\n" + good + "\n```\n```json\n" + good + "\n```", "stop"],
      ["```json\n" + good + "\n```\n" + good, "stop"],
      ['```json\n{"status":"Done","data":{}}\n```', "stop"],
      ['Narrative. ```json\n{"status":"Done"', "stop"],
      [good, "length"],
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                choices: [{ message: { content }, finish_reason }],
              }),
            ),
        ),
      );
      await expect(
        generateSalary("key", "model", f.profile, f.apps[0]),
      ).rejects.toMatchObject({ code: "INVALID_MODEL_JSON" });
    }
  } finally {
    f.close();
  }
});

it("does not republish historical or interrupted task statuses on startup or unrelated generation", async () => {
  const f = fixture(4);
  try {
    f.repo.saveApplication({ ...f.apps[1], processingStatus: "Processing" });
    const history = [
      {
        id: randomUUID(),
        profileId: f.profile.id,
        applicationId: f.apps[0].id,
        action: "salary",
        state: "Done",
        stage: "Verified",
        error: "",
      },
      {
        id: randomUUID(),
        profileId: f.profile.id,
        applicationId: f.apps[1].id,
        action: "tailor",
        state: "Running",
        stage: "Generating",
        error: "",
      },
      {
        id: randomUUID(),
        profileId: f.profile.id,
        applicationId: f.apps[2].id,
        action: "tailor",
        state: "Error",
        stage: "Verified",
        error: "Status sync failed: old row no longer exists",
      },
    ];
    f.repo.db.connection
      .prepare("INSERT INTO career_settings(key,data) VALUES('batch_queue',?)")
      .run(JSON.stringify(history));
    const statuses = vi.fn(async () => {});
    const batch = registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        generate: async () => ({}),
        salary: async () => {},
        sync: async () => {},
        generationStatuses: statuses,
      },
    );
    await batch.flushStatuses();
    expect(statuses).not.toHaveBeenCalled();
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
    ).toBe("Ready");
    expect(
      f.repo.application(f.profile.id, f.apps[1].id).processingStatus,
    ).toBe("Failed");
    expect(f.handlers.get("career:batch:snapshot")!().tasks[2].stage).toBe(
      "Status sync failed",
    );
    f.handlers.get("career:batch:start")!(
      "salary",
      [f.profile.id],
      [f.apps[3].id],
    );
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(statuses.mock.calls.length).toBeGreaterThan(0);
    expect(
      statuses.mock.calls.every((call: any) =>
        call[1].every((app: any) => app.id === f.apps[3].id),
      ),
    ).toBe(true);
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
    ).toBe("Ready");
  } finally {
    f.close();
  }
});

it("retires completed status publishing before a later run after external Sheet edits", async () => {
  const f = fixture(2);
  try {
    const statuses = vi.fn(async () => {});
    const batch = registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        generate: async () => ({}),
        salary: async () => {},
        sync: async () => {},
        generationStatuses: statuses,
      },
    );
    f.handlers.get("career:batch:start")!(
      "salary",
      [f.profile.id],
      [f.apps[0].id],
    );
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    f.repo.saveApplication({
      ...f.repo.application(f.profile.id, f.apps[0].id),
      processingStatus: "Ready",
      error: "",
      title: "Edited in Sheets",
      url: "https://example.com/changed",
    });
    statuses.mockClear();
    f.handlers.get("career:batch:start")!(
      "salary",
      [f.profile.id],
      [f.apps[1].id],
    );
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(
      statuses.mock.calls.every((call: any) =>
        call[1].every((app: any) => app.id === f.apps[1].id),
      ),
    ).toBe(true);
    expect(f.repo.application(f.profile.id, f.apps[0].id)).toMatchObject({
      processingStatus: "Ready",
      title: "Edited in Sheets",
      url: "https://example.com/changed",
    });
  } finally {
    f.close();
  }
});

it("isolates a status row identity conflict while parallel salary and document jobs finish normally", async () => {
  const f = fixture(2);
  try {
    const bad = f.apps[0].id,
      good = f.apps[1].id;
    const saved: string[] = [];
    const statuses = vi.fn(async (_id: string, apps: typeof f.apps) => {
      if (apps.some((app) => app.id === bad))
        throw new CareerSheetIdentityError(
          bad,
          "This job moved or changed in Google Sheets. Refresh this date before saving.",
        );
      saved.push(
        ...apps
          .filter((app) => app.processingStatus === "Done")
          .map((app) => app.id),
      );
    });
    const salary = vi.fn(async (id: string, key: string) => {
        f.repo.saveApplication({ ...f.repo.application(id, key), ...salaryResult });
      }),
      generate = vi.fn(async (id: string, key: string) => {
        f.repo.saveApplication({ ...f.repo.application(id, key), ...documentLinks });
        return {};
      });
    const batch = registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        generate,
        salary,
        sync: async () => {},
        generationStatuses: statuses,
        reconcile: async () => {},
      },
    );
    f.handlers.get("career:batch:start")!("salary", [f.profile.id]);
    f.handlers.get("career:batch:start")!("tailor", [f.profile.id]);
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    const tasks = f.handlers.get("career:batch:snapshot")!().tasks;
    expect(
      tasks
        .filter((t: any) => t.applicationId === good)
        .every((t: any) => t.state === "Done" && !t.error),
    ).toBe(true);
    expect(
      tasks
        .filter((t: any) => t.applicationId === bad)
        .every(
          (t: any) => t.state === "Error" && t.stage === "Status sync failed",
        ),
    ).toBe(true);
    expect(saved).toContain(good);
    expect(salary).toHaveBeenCalledTimes(2);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(
      statuses.mock.calls.some(
        (call) => call[1].length === 1 && call[1][0].id === good,
      ),
    ).toBe(true);
  } finally {
    f.close();
  }
});

it("accepts prose-wrapped salary JSON with a long explanation without wasting retries", async () => {
  const f = fixture();
  try {
    const explanation =
      "Detailed salary calculation and final range reasoning. ".repeat(16);
    const value = {
      status: "Done",
      data: {
        found: true,
        isEstimated: false,
        isRange: true,
        currency: "$",
        minAnnualK: 210,
        maxAnnualK: 260,
        explanation,
      },
    };
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "Salary result:\n" +
                    JSON.stringify(value) +
                    "\nCalculation complete.",
                },
                finish_reason: "stop",
              },
            ],
          }),
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const result = await generateSalary("key", "model", f.profile, f.apps[0]);
    expect(result).toMatchObject({ min: 210000, max: 260000, explanation });
    f.repo.saveApplication({
      ...f.apps[0],
      salaryExplanation: result.explanation,
    });
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).salaryExplanation,
    ).toBe(explanation);
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

it("extracts resume and cover JSON from provider prose while preserving the exact template contract", async () => {
  const f = fixture();
  try {
    const value = {
      status: "Done",
      data: { summary: "Verified summary", coverText: "Verified cover" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content:
                      "Your result:\n" +
                      JSON.stringify(value) +
                      "\nEnd of result.",
                  },
                  finish_reason: "stop",
                },
              ],
            }),
          ),
      ),
    );
    const result = await generateCareer(
      "key",
      "model",
      f.profile,
      f.apps[0],
      undefined,
      {
        resume: "<html>{{data.summary}}</html>",
        cover: "<html>{{data.coverText}}</html>",
      },
    );
    expect(result.data).toEqual(value.data);
  } finally {
    f.close();
  }
});

it("syncs results once per profile and generation kind while other groups keep running", async () => {
  const f = fixture(2);
  const release: Record<string, () => void> = {};
  try {
    const second = f.repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Second",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const other = f.repo.saveApplication({
      ...f.apps[0],
      ...documentLinks,
      id: randomUUID(),
      profileId: second.id,
    });
    const gate = (id: string, kind: string) =>
      new Promise<void>((resolve) => {
        release[id + kind] = resolve;
      });
    const salaries = new Map([
      [f.profile.id, gate(f.profile.id, "salary")],
      [second.id, gate(second.id, "salary")],
    ]);
    const covers = gate(f.profile.id, "tailor");
    const results = vi.fn(
        async (_id: string, _kind: "salary" | "tailor", _keys: string[]) => {},
      ),
      statuses = vi.fn(async (_id: string, _apps: typeof f.apps) => {});
    const batch = registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        salary: async (id, key) => {
          await salaries.get(id);
          f.repo.saveApplication({
            ...f.repo.application(id, key),
            salaryMin: 120000,
            salaryMax: 160000,
          });
        },
        generate: async (id, key) => {
          await covers;
          f.repo.saveApplication({
            ...f.repo.application(id, key),
            ...documentLinks,
          });
          return {};
        },
        generationResults: results,
        generationStatuses: statuses,
      },
    );
    f.handlers.get("career:batch:start")!("salary", [f.profile.id, second.id]);
    f.handlers.get("career:batch:start")!("tailor", [f.profile.id]);
    await vi.waitFor(() =>
      expect(
        f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
      ).toBe("Processing"),
    );
    expect(results).not.toHaveBeenCalled();
    expect(statuses.mock.calls.filter(([, apps]) => apps.every(a => a.processingStatus === "Done"))).toHaveLength(0);
    release[f.profile.id + "salary"]();
    await vi.waitFor(() => expect(results).toHaveBeenCalledTimes(1));
    expect(results.mock.calls[0]).toEqual([
      f.profile.id,
      "salary",
      expect.arrayContaining(f.apps.map((a) => a.id)),
    ]);
    expect(results.mock.calls[0][2]).toHaveLength(2);
    expect(statuses.mock.calls.filter(([, apps]) => apps.every(a => a.processingStatus === "Done"))).toHaveLength(0);
    expect(batch.running()).toBe(true);
    release[second.id + "salary"]();
    await vi.waitFor(() => expect(statuses.mock.calls.filter(([, apps]) => apps.every(a => a.processingStatus === "Done"))).toHaveLength(1));
    expect(results.mock.calls[1]).toEqual([second.id, "salary", [other.id]]);
    expect(statuses.mock.calls.find(([, apps]) => apps.every(a => a.processingStatus === "Done"))?.[0]).toBe(second.id);
    expect(batch.running()).toBe(true);
    release[f.profile.id + "tailor"]();
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(results).toHaveBeenCalledTimes(3);
    expect(results.mock.calls[2][1]).toBe("tailor");
    expect(statuses.mock.calls.filter(([, apps]) => apps.every(a => a.processingStatus === "Done"))).toHaveLength(2);
  } finally {
    Object.values(release).forEach((fn) => fn());
    f.close();
  }
});

it("flushes completed results after cancellation without waiting for unstarted jobs", async () => {
  const f = fixture(2);
  try {
    let started = 0;
    const results = vi.fn(
        async (_id: string, _kind: "salary" | "tailor", _keys: string[]) => {},
      ),
      statuses = vi.fn(async (_id: string, _apps: typeof f.apps) => {});
    const batch = registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        generate: async () => ({}),
        salary: async (_id, key, signal) => {
          started++;
          if (key === f.apps[0].id) {
            f.repo.saveApplication({ ...f.repo.application(_id, key), ...salaryResult, ...documentLinks });
            return;
          }
          await new Promise<void>((_, reject) =>
            signal!.addEventListener("abort", () => reject(signal!.reason), {
              once: true,
            }),
          );
        },
        generationResults: results,
        generationStatuses: statuses,
      },
    );
    f.handlers.get("career:batch:start")!("salary", [f.profile.id]);
    await vi.waitFor(() => expect(started).toBe(2));
    await vi.waitFor(() =>
      expect(
        f.handlers.get("career:batch:snapshot")!().tasks.some(
          (t: any) => t.state === "Done",
        ),
      ).toBe(true),
    );
    expect(results).not.toHaveBeenCalled();
    f.handlers.get("career:batch:cancel")!();
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(results).toHaveBeenCalledTimes(1);
    expect(statuses.mock.calls.some(([, apps]) => apps.some(a => a.processingStatus === "Processing"))).toBe(true);
    expect(statuses.mock.calls.at(-1)?.[1].some(a => a.processingStatus === "Done")).toBe(true);
  } finally {
    f.close();
  }
});

it("cleans newly Not Valid workflow rows after both result groups and final readback, preserving jobs outside its scope", async () => {
  const f = fixture(4);
  try {
    const events: string[] = [];
    const rejected = f.apps[0],
      valid = f.apps[1],
      outside = f.apps[2];
    f.repo.saveApplication({ ...outside, processingStatus: "Not Valid" });
    registerCareerBatch(
      (key, fn) => f.handlers.set(key, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        syncDate: async () => {},
        salary: async (id, key) => {
          if (key === rejected.id)
            throw new CareerNotValidError("Wrong currency");
          f.repo.saveApplication({ ...f.repo.application(id, key), ...salaryResult });
        },
        generate: async (id, key) => {
          f.repo.saveApplication({ ...f.repo.application(id, key), ...documentLinks });
          return {};
        },
        generationResults: async (_id, kind) => {
          events.push("results:" + kind);
        },
        generationStatuses: async () => {
          events.push("statuses");
        },
        reconcile: async () => {
          events.push("readback");
          // A stale sheet response must never revive the rejected generation outcome.
          f.repo.saveApplication({
            ...f.repo.application(f.profile.id, rejected.id),
            processingStatus: "Ready",
          });
        },
        remove: async (id, keys) => {
          events.push("remove");
          f.repo.deleteApplications(id, keys);
          return keys.length;
        },
      },
    );
    f.handlers.get("career:batch:start")!(
      "workflow",
      [f.profile.id],
      [rejected.id, valid.id],
      { date: "2026-10-26" },
    );
    await vi.waitFor(() =>
      expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
    );
    expect(events.indexOf("remove")).toBeGreaterThan(
      events.indexOf("results:salary"),
    );
    expect(events.indexOf("remove")).toBeGreaterThan(
      events.indexOf("results:tailor"),
    );
    expect(events.indexOf("remove")).toBeGreaterThan(
      events.indexOf("readback"),
    );
    expect(
      f.repo.applications(f.profile.id).some((a) => a.id === rejected.id),
    ).toBe(false);
    expect(f.repo.application(f.profile.id, outside.id).processingStatus).toBe(
      "Not Valid",
    );
    expect(f.repo.application(f.profile.id, valid.id).processingStatus).toBe(
      "Done",
    );
  } finally {
    f.close();
  }
});

it("reports final workflow cleanup failure instead of claiming unremoved rows were deleted", async () => {
  const f = fixture();
  try {
    registerCareerBatch(
      (key, fn) => f.handlers.set(key, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        syncDate: async () => {},
        salary: async () => {
          throw new CareerNotValidError("Wrong currency");
        },
        generate: async () => ({}),
        remove: async () => 0,
      },
    );
    f.handlers.get("career:batch:start")!("workflow", [f.profile.id]);
    await vi.waitFor(() =>
      expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
    );
    expect(
      f.handlers.get("career:batch:snapshot")!().tasks.find(
        (t: any) => t.action === "workflow",
      ),
    ).toMatchObject({ state: "Error", stage: "Not Valid cleanup failed" });
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
    ).toBe("Not Valid");
  } finally {
    f.close();
  }
});

it.each(["salary", "tailor", "workflow"])(
  "aggressive %s retries only its failed actions after a full pass and leaves successful or unselected jobs alone",
  async (kind) => {
    vi.useFakeTimers();
    const f = fixture(2);
    try {
      const counts = { salary: 0, tailor: 0 };
      const work = (action: "salary" | "tailor") => async (id: string, key: string) => {
        counts[action]++;
        if (counts[action] <= 4)
          throw Object.assign(new Error("HTTP 502"), { status: 502 });
        f.repo.saveApplication({ ...f.repo.application(id, key), ...(action === "salary" ? salaryResult : documentLinks) });
        return {};
      };
      registerCareerBatch(
        (key, fn) => f.handlers.set(key, fn),
        f.repo,
        () => null as any,
        {
          unlocked: () => {},
          locked: async (_id, fn) => fn(),
          sync: async () => {},
          syncDate: async () => {},
          salary: work("salary"),
          generate: work("tailor"),
        },
      );
      f.handlers.get("career:batch:start")!(
        kind,
        [f.profile.id],
        [f.apps[0].id],
        { aggressive: true },
      );
      await vi.runAllTimersAsync();
      expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false);
      expect(counts.salary).toBe(kind === "tailor" ? 0 : 5);
      expect(counts.tailor).toBe(kind === "salary" ? 0 : 5);
      expect(
        f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
      ).toBe(kind === "workflow" ? "Done" : "Ready");
      expect(
        f.repo.application(f.profile.id, f.apps[1].id).processingStatus,
      ).toBe("Ready");
    } finally {
      vi.useRealTimers();
      f.close();
    }
  },
);

it("cancels aggressive mode during its retry-pass wait and does not retry permanent errors", async () => {
  vi.useFakeTimers();
  const f = fixture(2);
  try {
    const salary = vi.fn(async (_id: string, key: string) => {
      throw Object.assign(
        new Error(key === f.apps[0].id ? "HTTP 502" : "HTTP 401"),
        { status: key === f.apps[0].id ? 502 : 401 },
      );
    });
    registerCareerBatch(
      (key, fn) => f.handlers.set(key, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        salary,
        generate: async () => ({}),
      },
    );
    f.handlers.get("career:batch:start")!("salary", [f.profile.id], undefined, {
      aggressive: true,
    });
    await vi.advanceTimersByTimeAsync(1500);
    expect(
      f.handlers.get("career:batch:snapshot")!().tasks.some((t: any) =>
        t.stage?.includes("Waiting for aggressive"),
      ),
    ).toBe(true);
    f.handlers.get("career:batch:cancel")!();
    await vi.runAllTimersAsync();
    expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false);
    expect(
      salary.mock.calls.filter((call) => call[1] === f.apps[0].id),
    ).toHaveLength(4);
    expect(
      salary.mock.calls.filter((call) => call[1] === f.apps[1].id),
    ).toHaveLength(1);
  } finally {
    vi.useRealTimers();
    f.close();
  }
});

it.each(["salary", "tailor", "workflow"])(
  "only-empty/failed mode for %s skips existing successful results per action",
  async (kind) => {
    const f = fixture(4);
    try {
      const complete = {
        salaryMin: 100000,
        salaryMax: 120000,
        resumeUrl: "https://example.com/resume",
        coverUrl: "https://example.com/cover",
      };
      f.repo.saveApplication({
        ...f.apps[0],
        ...complete,
        processingStatus: "Done",
      });
      f.repo.saveApplication({
        ...f.apps[1],
        ...complete,
        salaryMin: 0,
        salaryMax: 0,
      });
      f.repo.saveApplication({ ...f.apps[2], ...complete, coverUrl: "" });
      f.repo.saveApplication({
        ...f.apps[3],
        ...complete,
        processingStatus: "Failed",
      });
      const salary = vi.fn(async () => {}),
        generate = vi.fn(async () => ({}));
      registerCareerBatch(
        (key, fn) => f.handlers.set(key, fn),
        f.repo,
        () => null as any,
        {
          unlocked: () => {},
          locked: async (_id, fn) => fn(),
          sync: async () => {},
          syncDate: async () => {},
          salary,
          generate,
        },
      );
      f.handlers.get("career:batch:start")!(kind, [f.profile.id], undefined, {
        onlyMissingOrFailed: true,
      });
      await vi.waitFor(() =>
        expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
      );
      expect(salary).toHaveBeenCalledTimes(kind === "tailor" ? 0 : 2);
      expect(generate).toHaveBeenCalledTimes(kind === "salary" ? 0 : 2);
      const tasks = f.handlers.get("career:batch:snapshot")!().tasks;
      expect(tasks.some((t: any) => t.applicationId === f.apps[0].id)).toBe(
        false,
      );
    } finally {
      f.close();
    }
  },
);

it("aggressive workflow retains a successful salary while repeating only failed documents", async () => {
  vi.useFakeTimers();
  const f = fixture();
  try {
    const salary = vi.fn(async (id: string, key: string) => {
      f.repo.saveApplication({ ...f.repo.application(id, key), ...salaryResult });
    });
    const generate = vi.fn(async (id: string, key: string) => {
      if (generate.mock.calls.length <= 4) throw new CareerModelOutputError();
      f.repo.saveApplication({ ...f.repo.application(id, key), ...documentLinks });
      return {};
    });
    registerCareerBatch(
      (key, fn) => f.handlers.set(key, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        salary,
        generate,
      },
    );
    f.handlers.get("career:batch:start")!(
      "workflow",
      [f.profile.id],
      undefined,
      { aggressive: true },
    );
    await vi.runAllTimersAsync();
    expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false);
    expect(salary).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(5);
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
    ).toBe("Done");
  } finally {
    vi.useRealTimers();
    f.close();
  }
});

it.each([true, false])(
  "workflow Not Valid removal option %s applies before and after generation",
  async (removeNotValid) => {
    const f = fixture(3);
    try {
      f.repo.saveApplication({ ...f.apps[0], processingStatus: "Not Valid" });
      const removed: string[] = [];
      const salary = vi.fn(async (_id: string, key: string) => {
        if (key === f.apps[1].id)
          throw new CareerNotValidError("Wrong profile");
      });
      registerCareerBatch(
        (key, fn) => f.handlers.set(key, fn),
        f.repo,
        () => null as any,
        {
          unlocked: () => {},
          locked: async (_id, fn) => fn(),
          sync: async () => {},
          salary,
          generate: async () => ({}),
          remove: async (id, keys) => {
            removed.push(...keys);
            f.repo.deleteApplications(id, keys);
            return keys.length;
          },
        },
      );
      f.handlers.get("career:batch:start")!(
        "workflow",
        [f.profile.id],
        undefined,
        { removeNotValid },
      );
      await vi.waitFor(() =>
        expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
      );
      expect(new Set(removed)).toEqual(
        new Set(removeNotValid ? [f.apps[0].id, f.apps[1].id] : []),
      );
      expect(salary.mock.calls.some((call) => call[1] === f.apps[0].id)).toBe(
        false,
      );
      if (!removeNotValid) {
        expect(
          f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
        ).toBe("Not Valid");
        expect(
          f.repo.application(f.profile.id, f.apps[1].id).processingStatus,
        ).toBe("Not Valid");
      }
    } finally {
      f.close();
    }
  },
);

it("waits five seconds for late red formatting, then queues empty results independently even with Done status", async () => {
  vi.useFakeTimers();
  const f = fixture(3);
  try {
    f.repo.saveApplication({
      ...f.apps[0],
      processingStatus: "Done",
      salaryText: "?",
      resumeUrl: "https://example.com/resume",
      coverUrl: "https://example.com/cover",
    });
    f.repo.saveApplication({
      ...f.apps[1],
      processingStatus: "Done",
      salaryMin: 100000,
      salaryMax: 120000,
      resumeUrl: "",
      coverUrl: "https://example.com/cover",
    });
    const start = Date.now(),
      debug = vi.fn();
    let redReady = false;
    setTimeout(() => {
      redReady = true;
    }, 4999);
    const removeRed = vi.fn(async (id: string, keys: string[]) => {
      expect(Date.now() - start).toBeGreaterThanOrEqual(5000);
      expect(redReady).toBe(true);
      f.repo.deleteApplications(id, [f.apps[2].id]);
      return 1;
    });
    const salary = vi.fn(async (_id: string, _key: string) => {}),
      generate = vi.fn(async (_id: string, _key: string) => ({}));
    registerCareerBatch(
      (key, fn) => f.handlers.set(key, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        syncDate: async () => {},
        removeRed,
        salary,
        generate,
        debug,
      },
    );
    f.handlers.get("career:batch:start")!(
      "workflow",
      [f.profile.id],
      undefined,
      { onlyMissingOrFailed: true },
    );
    await vi.advanceTimersByTimeAsync(4999);
    expect(removeRed).not.toHaveBeenCalled();
    expect(salary).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(salary).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(salary.mock.calls[0][1]).toBe(f.apps[0].id);
    expect(generate.mock.calls[0][1]).toBe(f.apps[1].id);
    expect(debug.mock.calls.map((call) => call[0]).join("\n")).toContain(
      "salary queued=1; documents queued=1",
    );
  } finally {
    vi.useRealTimers();
    f.close();
  }
});

it("can cancel the conditional-formatting wait before cleanup or generation starts", async () => {
  vi.useFakeTimers();
  const f = fixture();
  try {
    const removeRed = vi.fn(async () => 0),
      salary = vi.fn(async () => {});
    registerCareerBatch(
      (key, fn) => f.handlers.set(key, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        removeRed,
        salary,
        generate: async () => ({}),
      },
    );
    f.handlers.get("career:batch:start")!("workflow", [f.profile.id]);
    await vi.advanceTimersByTimeAsync(1000);
    f.handlers.get("career:batch:cancel")!();
    await vi.runAllTimersAsync();
    expect(removeRed).not.toHaveBeenCalled();
    expect(salary).not.toHaveBeenCalled();
    expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false);
  } finally {
    vi.useRealTimers();
    f.close();
  }
});

it.each([true, false])(
  "cleans Not Valid rows before the next aggressive pass only when removal is enabled (%s)",
  async (removeNotValid) => {
    vi.useFakeTimers();
    const f = fixture(2);
    try {
      const events: string[] = [];
      let attempts = 0;
      const salary = vi.fn(async (_id: string, key: string) => {
        if (key === f.apps[1].id) {
          attempts++;
          events.push("salary:" + attempts);
          if (attempts <= 4)
            throw Object.assign(new Error("HTTP 502"), { status: 502 });
        }
      });
      registerCareerBatch(
        (key, fn) => f.handlers.set(key, fn),
        f.repo,
        () => null as any,
        {
          unlocked: () => {},
          locked: async (_id, fn) => fn(),
          sync: async () => {},
          salary,
          generate: async (_id, key) => {
            if (key === f.apps[0].id)
              throw new CareerNotValidError("Wrong profile");
            return {};
          },
          remove: async (id, keys) => {
            events.push("remove");
            f.repo.deleteApplications(id, keys);
            return keys.length;
          },
        },
      );
      f.handlers.get("career:batch:start")!(
        "workflow",
        [f.profile.id],
        undefined,
        { aggressive: true, removeNotValid },
      );
      await vi.runAllTimersAsync();
      expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false);
      expect(attempts).toBe(5);
      if (removeNotValid) {
        expect(events.indexOf("remove")).toBeGreaterThan(
          events.indexOf("salary:4"),
        );
        expect(events.indexOf("remove")).toBeLessThan(
          events.indexOf("salary:5"),
        );
        expect(
          f.repo
            .applications(f.profile.id)
            .some((app) => app.id === f.apps[0].id),
        ).toBe(false);
      } else {
        expect(events).not.toContain("remove");
        expect(
          f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
        ).toBe("Not Valid");
      }
    } finally {
      vi.useRealTimers();
      f.close();
    }
  },
);

it("stops aggressive retries for a profile when its required Not Valid cleanup fails", async () => {
  vi.useFakeTimers();
  const f = fixture(2);
  try {
    let attempts = 0;
    registerCareerBatch(
      (key, fn) => f.handlers.set(key, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        sync: async () => {},
        salary: async (_id, key) => {
          if (key === f.apps[1].id) {
            attempts++;
            throw Object.assign(new Error("HTTP 502"), { status: 502 });
          }
        },
        generate: async (_id, key) => {
          if (key === f.apps[0].id)
            throw new CareerNotValidError("Wrong profile");
          return {};
        },
        remove: async () => {
          throw new Error("Sheet permissions changed");
        },
      },
    );
    f.handlers.get("career:batch:start")!(
      "workflow",
      [f.profile.id],
      undefined,
      { aggressive: true },
    );
    await vi.runAllTimersAsync();
    expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false);
    expect(attempts).toBe(4);
    expect(
      f.handlers.get("career:batch:snapshot")!().tasks.find(
        (task: any) => task.action === "workflow",
      ),
    ).toMatchObject({ state: "Error", stage: "Not Valid cleanup failed" });
  } finally {
    vi.useRealTimers();
    f.close();
  }
});

it("keeps Google Sheet protection through parallel salary/document generation, final sync and verification", async () => {
  const f = fixture(); let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const events: string[] = [];
  try {
    f.repo.saveConfig({ model: "", lockSheetsDuringGeneration: true });
    const batch = registerCareerBatch((k, fn) => f.handlers.set(k, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(),
      protectGeneration: async () => { events.push("protect"); },
      releaseProtection: async () => { events.push("unlock"); },
      salary: async () => { events.push("salary"); await gate; },
      generate: async () => { events.push("documents"); await gate; return {}; },
      sync: async () => {}, generationResults: async () => { events.push("results"); },
      generationStatuses: async () => { events.push("status"); },
      reconcile: async (id, key) => { events.push("verify"); return f.repo.application(id, key); },
    });
    f.handlers.get("career:batch:start")!("salary", [f.profile.id], [f.apps[0].id]);
    f.handlers.get("career:batch:start")!("tailor", [f.profile.id], [f.apps[0].id]);
    await vi.waitFor(() => { expect(events).toContain("salary"); expect(events).toContain("documents"); });
    expect(events.indexOf("protect")).toBeLessThan(events.indexOf("salary"));
    expect(events).not.toContain("unlock");
    finish();
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(events).toContain("results"); expect(events).toContain("verify");
    expect(events.at(-1)).toBe("unlock");
  } finally { finish(); f.close(); }
});

it("fails safely before AI on protection errors and attempts cleanup", async () => {
  const f = fixture(), salary = vi.fn(async () => {}), release = vi.fn(async () => {});
  try {
    f.repo.saveConfig({ model: "", lockSheetsDuringGeneration: true });
    const batch = registerCareerBatch((k, fn) => f.handlers.set(k, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(), generate: async () => ({}), salary, sync: async () => {},
      protectGeneration: async () => { throw new Error("Cannot protect sheet"); }, releaseProtection: release,
    });
    f.handlers.get("career:batch:start")!("salary", [f.profile.id], [f.apps[0].id]);
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(salary).not.toHaveBeenCalled(); expect(release).toHaveBeenCalledOnce();
    expect(f.handlers.get("career:batch:snapshot")!().tasks[0]).toMatchObject({ state: "Error", error: "Cannot protect sheet" });
  } finally { f.close(); }
});


it("removes temporary Google Sheet protection when a running generation is cancelled", async () => {
  const f = fixture();
  const release = vi.fn(async () => {});
  let started = false, finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const batch = registerCareerBatch((key, fn) => f.handlers.set(key, fn), f.repo, () => null as any, {
    unlocked: () => {}, locked: async (_id, fn) => fn(), sync: async () => {},
    generate: async () => ({}), protectGeneration: async () => {}, releaseProtection: release,
    salary: async () => { started = true; await gate; },
  });
  try {
    f.repo.saveConfig({ model: "", lockSheetsDuringGeneration: true });
    f.handlers.get("career:batch:start")!("salary", [f.profile.id], [f.apps[0].id]);
    await vi.waitFor(() => expect(started).toBe(true));
    f.handlers.get("career:batch:cancel")!();
    finish();
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(release).toHaveBeenCalledOnce();
  } finally { finish(); f.close(); }
});

it.each(["Paused","Retired","Archived"] as const)("rejects direct batch generation, import and removal for %s profiles before side effects", async status => {
  const f=fixture(), salary=vi.fn(async()=>{}), append=vi.fn(async()=>0),remove=vi.fn(async()=>0);
  try {
    f.repo.saveProfile({...f.profile,status});
    registerCareerBatch((key,fn)=>f.handlers.set(key,fn),f.repo,()=>null as any,{
      unlocked:()=>{},locked:async(_id,fn)=>fn(),sync:async()=>{},generate:async()=>({}),salary,append,remove,
    });
    for(const [channel,args] of [["career:batch:start",["salary",[f.profile.id]]],["career:batch:import",[[f.profile.id],"https://example.com"]],["career:batch:remove",[[f.profile.id],[f.apps[0].id]]]] as [string,any[]][])
      await expect(Promise.resolve().then(()=>f.handlers.get(channel)!(...args))).rejects.toThrow("read-only");
    expect(salary).not.toHaveBeenCalled();expect(append).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled();
  } finally {f.close();}
});


it.each([2, 3])("caps concurrent jobs across %i parallel profile slots and reduces new starts after five HTTP 429 responses", async profileConcurrency => {
  const f = fixture();
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const unlock = vi.fn();
  let reachedFour = false;
  let sendFifth!: () => void;
  const beforeFifth = new Promise<void>(resolve => { sendFifth = resolve; });
  try {
    f.repo.saveConfig({ model: "", profileConcurrency, generationConcurrency: 2, lockSheetsDuringGeneration: true });
    const profiles = [f.profile, ...["Second", "Third"].map(name =>
      f.repo.saveProfile({ ...f.profile, id: randomUUID(), name }))];
    const jobs = [f.apps[0], ...profiles.slice(1).map(p =>
      f.repo.saveApplication({ ...f.apps[0], id: randomUUID(), profileId: p.id }))];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 429 })));
    const batch = registerCareerBatch((k, fn) => f.handlers.set(k, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(),
      protectGeneration: async () => {}, releaseProtection: async id => { unlock(id); },
      salary: async id => {
        started.push(id);
        if (id === profiles[0].id) {
          for (let i = 0; i < 4; i++)
            await expect(apiJson("https://example.com/test")).rejects.toThrow("HTTP 429");
          reachedFour = true;
          await beforeFifth;
          await expect(apiJson("https://example.com/test")).rejects.toThrow("HTTP 429");
        }
        if (id !== profiles[2].id) await new Promise<void>(resolve => finish.set(id, resolve));
      },
      generate: async () => ({}), sync: async () => {},
    });
    f.handlers.get("career:batch:start")!("salary", profiles.map(p => p.id), jobs.map(j => j.id));
    await vi.waitFor(() => expect(reachedFour).toBe(true));
    expect(f.handlers.get("career:batch:snapshot")!(false).rateLimitWarning).toBe("");
    sendFifth();
    await vi.waitFor(() => expect(finish.size).toBe(2));
    expect(started).toEqual(profiles.slice(0, 2).map(p => p.id));
    expect(f.handlers.get("career:batch:snapshot")!(false).rateLimitWarning).toContain("to 1");
    finish.get(profiles[1].id)!();
    await vi.waitFor(() => expect(unlock).toHaveBeenCalledWith(profiles[1].id));
    expect(started).toHaveLength(2);
    finish.get(profiles[0].id)!();
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(started).toEqual(profiles.map(p => p.id));
    expect(unlock).toHaveBeenCalledTimes(3);
    expect(f.repo.config().profileConcurrency).toBe(profileConcurrency);
  } finally {
    sendFifth();
    for (const resolve of finish.values()) resolve();
    f.close();
  }
});

it("unlocks each profile after its own results and verification, before starting the next profile", async () => {
  const f = fixture();
  const events: string[] = [];
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  try {
    f.repo.saveConfig({ profileConcurrency: 1, model: "", lockSheetsDuringGeneration: true });
    const second = f.repo.saveProfile({ ...f.profile, id: randomUUID(), name: "Second" });
    const job = f.repo.saveApplication({ ...f.apps[0], id: randomUUID(), profileId: second.id });
    const batch = registerCareerBatch((k, fn) => f.handlers.set(k, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(),
      protectGeneration: async id => { events.push("protect:" + id); },
      releaseProtection: async id => { events.push("unlock:" + id); },
      salary: async id => { events.push("salary:" + id); if (id === second.id) await gate; },
      generate: async () => ({}), sync: async () => {},
      generationResults: async id => { events.push("results:" + id); },
      generationStatuses: async id => { events.push("status:" + id); },
      reconcile: async (id, key) => { events.push("verify:" + id); return f.repo.application(id, key); },
    });
    f.handlers.get("career:batch:start")!("salary", [f.profile.id, second.id], [f.apps[0].id, job.id]);
    await vi.waitFor(() => expect(events).toContain("salary:" + second.id));
    expect(batch.running()).toBe(true);
    expect(events.indexOf("results:" + f.profile.id)).toBeLessThan(events.indexOf("unlock:" + f.profile.id));
    expect(events.indexOf("verify:" + f.profile.id)).toBeLessThan(events.indexOf("unlock:" + f.profile.id));
    expect(events.indexOf("unlock:" + f.profile.id)).toBeLessThan(events.indexOf("protect:" + second.id));
    expect(events).not.toContain("unlock:" + second.id);
    expect(batch.protectionProfiles()).toEqual([second.id]);
    finish();
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(events.at(-1)).toBe("unlock:" + second.id);
    expect(events.filter(e => e === "verify:" + f.profile.id)).toHaveLength(1);
  } finally { finish(); f.close(); }
});

it.each([true, false])("finishes aggressive workflow retries for one profile before moving to the next (protection=%s)", async lockSheetsDuringGeneration => {
  vi.useFakeTimers();
  const f = fixture();
  const events: string[] = [], held = new Set<string>();
  let attempts = 0, finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  try {
    f.repo.saveConfig({ profileConcurrency: 1, model: "", lockSheetsDuringGeneration, generationConcurrency: 2 });
    const second = f.repo.saveProfile({ ...f.profile, id: randomUUID(), name: "Second" });
    f.repo.saveApplication({ ...f.apps[0], id: randomUUID(), profileId: second.id });
    const batch = registerCareerBatch((key, fn) => f.handlers.set(key, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(),
      protectGeneration: async id => { if (!held.has(id)) events.push("protect:" + id); held.add(id); },
      releaseProtection: async id => { if (batch.protectionProfiles().includes(id)) return; if (held.has(id)) events.push("unlock:" + id); held.delete(id); },
      sync: async id => { events.push("sync:" + id); },
      salary: async id => {
        events.push("salary:" + id);
        if (id === f.profile.id && ++attempts <= 4) throw Object.assign(new Error("HTTP 502"), { status: 502 });
        if (id === second.id) await gate;
      },
      generate: async id => { events.push("documents:" + id); return {}; },
      generationResults: async id => { events.push("results:" + id); },
      generationStatuses: async id => { events.push("statuses:" + id); },
      reconcile: async id => { events.push("verify:" + id); },
    });
    f.handlers.get("career:batch:start")!("workflow", [f.profile.id, second.id], undefined, { aggressive: true });
    await vi.runAllTimersAsync();
    expect(attempts).toBe(5);
    expect(events.filter(event => event === "sync:" + f.profile.id)).toHaveLength(1);
    const secondStart = events.indexOf("sync:" + second.id);
    expect(secondStart).toBeGreaterThan(events.lastIndexOf("salary:" + f.profile.id));
    expect(secondStart).toBeGreaterThan(events.lastIndexOf("verify:" + f.profile.id));
    expect(batch.generationProfiles()).not.toContain(f.profile.id);
    const firstEvents = events.filter(event => event.endsWith(":" + f.profile.id));
    if (lockSheetsDuringGeneration) {
      expect(firstEvents[0]).toBe("protect:" + f.profile.id);
      expect(firstEvents.at(-1)).toBe("unlock:" + f.profile.id);
      expect(firstEvents.filter(event => event === "unlock:" + f.profile.id)).toHaveLength(1);
      expect(held).toEqual(new Set([second.id]));
    }
    finish();
    await vi.runAllTimersAsync();
    expect(batch.running()).toBe(false);
    expect(events.filter(event => event === "sync:" + second.id)).toHaveLength(1);
    expect(events.slice(secondStart).filter(event => event.endsWith(":" + f.profile.id))).toEqual([]);
    if (lockSheetsDuringGeneration) expect(held.size).toBe(0);
  } finally { finish(); await vi.runAllTimersAsync(); vi.useRealTimers(); f.close(); }
});

it.each([
  { stage: "protection", aggressive: false, failures: 1 },
  { stage: "refresh", aggressive: false, failures: 1 },
  { stage: "protection", aggressive: true, failures: 5 },
  { stage: "refresh", aggressive: true, failures: 5 },
])("retries workflow startup $stage failures without skipping a profile (aggressive=$aggressive)", async ({ stage, aggressive, failures }) => {
  vi.useFakeTimers();
  const f = fixture(), events: string[] = [], held = new Set<string>();
  let attempts = 0;
  try {
    f.repo.saveConfig({ profileConcurrency: 1, model: "", lockSheetsDuringGeneration: true, generationConcurrency: 2 });
    const second = f.repo.saveProfile({ ...f.profile, id: randomUUID(), name: "Second" });
    f.repo.saveApplication({ ...f.apps[0], id: randomUUID(), profileId: second.id });
    const failStartup = (id: string, step: string) => {
      if (id === f.profile.id && stage === step && ++attempts <= failures)
        throw new TypeError("fetch failed");
    };
    const batch = registerCareerBatch((key, fn) => f.handlers.set(key, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(),
      protectGeneration: async id => {
        // The remote lock may have succeeded even if its response was lost.
        held.add(id);
        failStartup(id, "protection");
      },
      releaseProtection: async id => { events.push("unlock:" + id); held.delete(id); },
      sync: async id => { events.push("sync:" + id); failStartup(id, "refresh"); },
      salary: async (id, key) => {
        events.push("salary:" + id);
        f.repo.saveApplication({ ...f.repo.application(id, key), ...salaryResult });
      },
      generate: async (id, key) => {
        events.push("documents:" + id);
        f.repo.saveApplication({ ...f.repo.application(id, key), ...documentLinks });
        return {};
      },
      generationResults: async id => { events.push("results:" + id); },
      reconcile: async id => { events.push("verify:" + id); },
    });
    f.handlers.get("career:batch:start")!("workflow", [f.profile.id, second.id], undefined, { aggressive });
    await vi.runAllTimersAsync();
    expect(attempts).toBeGreaterThan(failures);
    expect(batch.running()).toBe(false);
    const tasks = f.handlers.get("career:batch:snapshot")!().tasks;
    for (const id of [f.profile.id, second.id]) {
      expect(tasks.filter((task: any) => task.profileId === id).map((task: any) => [task.action, task.state]))
        .toEqual([["workflow", "Done"], ["salary", "Done"], ["tailor", "Done"]]);
      expect(events.filter(event => event === "salary:" + id)).toHaveLength(1);
      expect(events.filter(event => event === "documents:" + id)).toHaveLength(1);
      expect(events.filter(event => event === "unlock:" + id)).toHaveLength(1);
    }
    const unlock = events.indexOf("unlock:" + f.profile.id);
    expect(unlock).toBeGreaterThan(events.indexOf("verify:" + f.profile.id));
    expect(events.indexOf("sync:" + second.id)).toBeGreaterThan(unlock);
    expect(held.size).toBe(0);
  } finally { f.handlers.get("career:batch:cancel")?.(); await vi.runAllTimersAsync(); vi.useRealTimers(); f.close(); }
});

it.each(["salary", "workflow"])("holds protection during aggressive %s backoff and unlocks safely on cancellation without starting another profile", async failureStage => {
  vi.useFakeTimers();
  const f = fixture(), held = new Set<string>(), events: string[] = [];
  let attempts = 0;
  try {
    f.repo.saveConfig({ profileConcurrency: 1, model: "", lockSheetsDuringGeneration: true, generationConcurrency: 2 });
    const second = f.repo.saveProfile({ ...f.profile, id: randomUUID(), name: "Second" });
    f.repo.saveApplication({ ...f.apps[0], id: randomUUID(), profileId: second.id });
    const batch = registerCareerBatch((key, fn) => f.handlers.set(key, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(),
      protectGeneration: async id => { held.add(id); },
      releaseProtection: async id => { events.push("unlock:" + id); held.delete(id); },
      sync: async id => {
        events.push("sync:" + id);
        if (failureStage === "workflow") { attempts++; throw new TypeError("fetch failed"); }
      },
      generate: async () => ({}), salary: async () => {
        if (failureStage === "salary") { attempts++; throw Object.assign(new Error("HTTP 502"), { status: 502 }); }
      },
    });
    f.handlers.get("career:batch:start")!("workflow", [f.profile.id, second.id], undefined, { aggressive: true });
    await vi.waitFor(() => expect(f.handlers.get("career:batch:snapshot")!().tasks.some((task: any) => task.retryCycle === 1)).toBe(true), { timeout: 20000, interval: 50 });
    expect(attempts).toBe(4);
    expect(held).toEqual(new Set([f.profile.id]));
    expect(batch.protectionProfiles()).toContain(f.profile.id);
    expect(events).not.toContain("sync:" + second.id);
    expect(events).not.toContain("unlock:" + f.profile.id);
    f.handlers.get("career:batch:cancel")!();
    await vi.runAllTimersAsync();
    expect(batch.running()).toBe(false);
    expect(held.size).toBe(0);
    expect(attempts).toBe(4);
    expect(events.filter(event => event === "unlock:" + f.profile.id)).toHaveLength(1);
    expect(events).not.toContain("sync:" + second.id);
  } finally { f.handlers.get("career:batch:cancel")?.(); await vi.runAllTimersAsync(); vi.useRealTimers(); f.close(); }
});

it("keeps recoverable result-sync and readback retries under the same profile's protection", async () => {
  vi.useFakeTimers();
  const f = fixture(), events: string[] = [], held = new Set<string>();
  let writes = 0, reads = 0;
  try {
    f.repo.saveConfig({ profileConcurrency: 1, model: "", lockSheetsDuringGeneration: true });
    const second = f.repo.saveProfile({ ...f.profile, id: randomUUID(), name: "Second" });
    f.repo.saveApplication({ ...f.apps[0], id: randomUUID(), profileId: second.id });
    const batch = registerCareerBatch((key, fn) => f.handlers.set(key, fn), f.repo, () => null as any, {
      unlocked: () => {}, locked: async (_id, fn) => fn(),
      protectGeneration: async id => { if (!held.has(id)) events.push("protect:" + id); held.add(id); },
      releaseProtection: async id => { events.push("unlock:" + id); held.delete(id); },
      sync: async id => { events.push("sync:" + id); },
      generate: async () => ({}), salary: async () => {},
      generationResults: async (id, kind) => {
        if (id === f.profile.id && kind === "tailor") {
          expect(held.has(id)).toBe(true); events.push("write:" + ++writes);
          if (writes <= 4) throw Object.assign(new Error("HTTP 503"), { status: 503 });
        }
      },
      reconcile: async id => {
        if (id === f.profile.id) {
          expect(held.has(id)).toBe(true); events.push("read:" + ++reads);
          if (reads <= 4) throw Object.assign(new Error("HTTP 503"), { status: 503 });
        }
      },
    });
    f.handlers.get("career:batch:start")!("workflow", [f.profile.id, second.id], undefined, { aggressive: true });
    await vi.runAllTimersAsync();
    expect(batch.running()).toBe(false);
    expect(writes).toBeGreaterThan(4);
    expect(reads).toBeGreaterThan(4);
    expect(events.filter(event => event === "protect:" + f.profile.id)).toHaveLength(1);
    expect(events.filter(event => event === "unlock:" + f.profile.id)).toHaveLength(1);
    expect(events.indexOf("unlock:" + f.profile.id)).toBeGreaterThan(events.lastIndexOf("read:" + reads));
    expect(events.indexOf("sync:" + second.id)).toBeGreaterThan(events.indexOf("unlock:" + f.profile.id));
    expect(events.filter(event => event === "sync:" + f.profile.id)).toHaveLength(1);
    expect(held.size).toBe(0);
  } finally { f.handlers.get("career:batch:cancel")?.(); await vi.runAllTimersAsync(); vi.useRealTimers(); f.close(); }
});
