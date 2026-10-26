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
import { registerCareerBatch } from "../../electron/features/career/batch";
import {
  profileSchema,
  applicationSchema,
  normalizeGenerationStatus,
} from "../../shared/career";
import {
  CareerNotValidError,
  CareerModelOutputError,
  requireAiStatus,
  canRetryGeneration,
} from "../../electron/features/career/generationControl";
import {
  generateCareer,
  generateSalary,
} from "../../electron/features/career/poe";
import { birthdayForSheet } from "../../shared/careerIdentity";
afterEach(() => vi.unstubAllGlobals());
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
    registerCareerBatch(
      (k, fn) => f.handlers.set(k, fn),
      f.repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_id, fn) => fn(),
        generate: async () => ({}),
        salary: async () => gate,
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
      ).toHaveLength(50),
    );
    expect(
      f.repo
        .applications(f.profile.id)
        .filter((a) => a.processingStatus === "Pending"),
    ).toHaveLength(1);
    release();
    await vi.waitFor(() =>
      expect(f.handlers.get("career:batch:snapshot")!().running).toBe(false),
    );
    expect(
      f.repo
        .applications(f.profile.id)
        .every((a) => a.processingStatus === "Done"),
    ).toBe(true);
    expect(statuses.mock.calls.length).toBeLessThan(8);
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
    const salary = vi.fn(async () => {
      if (invalid) throw new CareerNotValidError("EUR-only posting");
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
    expect(
      f.repo.application(f.profile.id, f.apps[0].id).processingStatus,
    ).toBe("Done");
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
    expect(sent.messages[1].content).toContain(
      "Do not search or browse the web",
    );
    expect(sent.messages[1].content).toContain(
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
