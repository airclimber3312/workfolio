import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({
  dialog: {},
  BrowserWindow: class {},
  safeStorage: {},
}));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  profileSchema,
  applicationSchema,
  applyStatuses,
} from "../../shared/career";
import { jobRuleReasons } from "../../shared/careerRules";
import { bidSalary } from "../../shared/careerSalary";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { registerCareerBatch } from "../../electron/features/career/batch";
import { normalizeCareerResponse } from "../../electron/features/career/poe";
import { renderDocument } from "../../electron/features/career/documents";
const profile = () =>
  profileSchema.parse({
    id: randomUUID(),
    name: "Sample",
    createdAt: 1,
    updatedAt: 1,
  });
const job = (p: string, i = 0) =>
  applicationSchema.parse({
    id: randomUUID(),
    profileId: p,
    date: "2026-10-17",
    title: "Engineer " + i,
    company: "Company " + i,
    url: "https://example.com/" + i,
    createdAt: i + 1,
    updatedAt: 1,
  });
it("evaluates all six supplied conditional rules per profile and leaves red tech labels irrelevant", () => {
  const p = {
      ...profile(),
      allowedStacks: ["Python"],
      globalBlacklist: ["Blocked"],
    },
    a = job(p.id),
    b = { ...job(p.id, 1), url: a.url },
    c = { ...job(p.id, 2), company: a.company, title: a.title },
    d = { ...job(p.id, 3), url: "https://micro1.ai/job" },
    e = { ...job(p.id, 4), company: "Blocked" },
    f = { ...job(p.id, 5), stack: "Ruby" },
    g = { ...job(p.id, 6), company: a.company },
    h = { ...job(p.id, 7), company: a.company },
    rules = jobRuleReasons(p, [a, b, c, d, e, f, g, h]);
  expect(rules.get(a.id)).toEqual([]);
  expect(rules.get(b.id)).toContain("Duplicate application link");
  expect(rules.get(c.id)).toContain("Duplicate job title and company");
  expect(rules.get(d.id)).toContain("micro1 link");
  expect(rules.get(e.id)).toContain("Blacklisted company");
  expect(rules.get(f.id)).toContain("Resume type is not allowed");
  expect(rules.get(h.id)).toContain("More than three jobs from this company");
  expect(
    jobRuleReasons(p, [{ ...a, stack: "Python backend" }]).get(a.id),
  ).toEqual([]);
});
it("keeps Apply Status separate from app-only progress and mirrors supplied bid branches", () => {
  const p = profile(),
    a = job(p.id);
  expect(applyStatuses).not.toContain("Interview");
  expect(
    applicationSchema.parse({
      ...a,
      status: "Interview",
      progress: "Interview",
    }),
  ).toMatchObject({ status: "Not Applied", progress: "Interview" });
  expect(
    bidSalary(p, { ...a, salaryMin: 100000, salaryMax: 240000 }),
  ).toMatchObject({ min: 180000, max: 200000 });
  expect(
    bidSalary(p, { ...a, salaryMin: 110000, salaryMax: 180000 }),
  ).toMatchObject({ min: 150000, max: 190000 });
  expect(
    bidSalary(
      { ...p, bidNormalSubtract: 10000 },
      { ...a, salaryMin: 130000, salaryMax: 170000 },
    ),
  ).toMatchObject({ min: 160000, max: 180000 });
});
it("maps legacy resume JSON into original HTML classes with variable employment counts, projects and signature", () => {
  const p = {
      ...profile(),
      employment: Array.from({ length: 4 }, (_, i) => ({
        id: randomUUID(),
        company: "Verified " + i,
        role: "Engineer",
        dates: "2020 - 2024",
        location: "US",
        details: "Actual work",
        projectName: "Verified project " + i,
      })),
      educationRecords: [
        {
          id: randomUUID(),
          school: "Verified School",
          degree: "BS",
          discipline: "CS",
          dates: "2010 - 2014",
        },
      ],
    },
    legacy = {
      summary: "Actual summary",
      tech_stack: ["Python"],
      company_experience_1: ["A"],
      company_experience_2: ["B"],
      company_experience_3: ["C"],
      company_experience_4: ["D"],
      cover_letter: "Dear team,\n\nActual letter",
    },
    r = normalizeCareerResponse(legacy, p),
    html = renderDocument(p, job(p.id), r, "resume"),
    cover = renderDocument(p, job(p.id), r, "cover");
  expect(r.experience).toHaveLength(4);
  expect(html).toContain("job-title-row");
  expect(html).toContain("project-name-inline");
  expect(html).toContain("Verified project 3");
  expect(html).toContain("edu-school");
  expect(html).toContain("Verified School");
  expect(cover).toContain("Best Regards,");
  expect(cover).toContain("Actual letter");
  expect(() =>
    normalizeCareerResponse({ summary: "FAILED: incompatible role" }, p),
  ).toThrow("incompatible");
});
it("pastes once into selected profiles with unique identities, skips duplicate/struck links, batches salary independently and removes flagged rows together", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-batch-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      q = repo.saveProfile(profile()),
      untouched = repo.saveProfile(profile());
    const salary = vi.fn(async () => {});
    registerCareerBatch(
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        generate: async () => ({}),
        salary,
        sync: async () => {},
      },
    );
    const row = (link: string, i: number) =>
        [
          i,
          "10/17/2026",
          "Engineer " + i,
          "Company " + i,
          link,
          "Actual job description",
          "Python",
        ].join("\t"),
      text = [
        row("https://example.com/good", 1),
        row("https://example.com/bad", 2),
      ].join("\n"),
      html =
        "<table><tr>" +
        Array.from({ length: 4 }, () => "<td/>").join("") +
        '<td style="text-decoration:line-through">https://example.com/bad</td></tr></table>';
    expect(
      await handlers.get("career:batch:import")!([p.id, q.id], text, html),
    ).toMatchObject({ imported: 2 });
    expect(repo.applications(p.id)).toHaveLength(1);
    expect(repo.applications(q.id)).toHaveLength(1);
    expect(repo.applications(untouched.id)).toHaveLength(0);
    expect(repo.applications(p.id)[0].id).not.toBe(
      repo.applications(q.id)[0].id,
    );
    expect(
      await handlers.get("career:batch:import")!([p.id, q.id], text, html),
    ).toMatchObject({ imported: 0, skipped: 2 });
    handlers.get("career:batch:start")!("salary", [p.id, q.id]);
    for (
      let i = 0;
      i < 100 && handlers.get("career:batch:snapshot")!().running;
      i++
    )
      await new Promise((r) => setTimeout(r, 5));
    expect(salary).toHaveBeenCalledTimes(2);
    expect(
      handlers.get("career:batch:snapshot")!().tasks.every(
        (t: any) => t.state === "Done",
      ),
    ).toBe(true);
    for (const id of [p.id, q.id])
      repo.saveApplication({ ...job(id, 8), url: "https://micro1.ai/role" });
    expect(
      await handlers.get("career:batch:remove")!([p.id, q.id], undefined, true),
    ).toBe(2);
    expect(repo.applications(p.id)).toHaveLength(1);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("records per-row failures, continues other profiles and exposes interrupted work for explicit retry", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-queue-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      q = repo.saveProfile(profile());
    repo.saveApplication(job(p.id));
    repo.saveApplication(job(q.id));
    const ops = {
      unlocked: () => {},
      locked: async <T>(_: string, fn: () => Promise<T>) => fn(),
      generate: async () => ({}),
      salary: async (id: string) => {
        if (id === p.id) throw new Error("Quota unavailable");
      },
      sync: async () => {},
    };
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      ops,
    );
    handlers.get("career:batch:start")!("salary", [p.id, q.id]);
    for (
      let i = 0;
      i < 100 && handlers.get("career:batch:snapshot")!().running;
      i++
    )
      await new Promise((r) => setTimeout(r, 5));
    const tasks = handlers.get("career:batch:snapshot")!().tasks;
    expect(tasks.find((t: any) => t.profileId === p.id)).toMatchObject({
      state: "Error",
      error: "Quota unavailable",
    });
    expect(tasks.find((t: any) => t.profileId === q.id).state).toBe("Done");
    ops.salary = vi.fn(async () => {});
    handlers.get("career:batch:start")!("retry", [p.id, q.id]);
    while (handlers.get("career:batch:snapshot")!().running)
      await new Promise((r) => setTimeout(r, 5));
    expect(ops.salary).toHaveBeenCalledTimes(1);
    expect(ops.salary).toHaveBeenCalledWith(p.id, expect.any(String));
    expect(
      handlers.get("career:batch:snapshot")!().tasks.every(
        (t: any) => t.state === "Done",
      ),
    ).toBe(true);
    repo.db.connection
      .prepare("UPDATE career_settings SET data=? WHERE key='batch_queue'")
      .run(JSON.stringify([{ ...tasks[0], state: "Running" }]));
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      ops,
    );
    expect(handlers.get("career:batch:snapshot")!().tasks[0]).toMatchObject({
      state: "Error",
      error: expect.stringContaining("shutdown"),
    });
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("continues native paste to other profiles when one Google Sheet is inaccessible", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-native-paste-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      q = repo.saveProfile(profile()),
      append = vi.fn(async (id: string, apps: ReturnType<typeof job>[]) => {
        if (id === p.id) throw new Error("Google Sheet permission denied");
        for (const a of apps) repo.saveApplication(a);
        return apps.length;
      });
    registerCareerBatch(
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        generate: async () => ({}),
        salary: async () => {},
        sync: async () => {},
        append,
      },
    );
    const result = await handlers.get("career:batch:import")!(
      [p.id, q.id],
      "https://example.com/new",
    );
    expect(result).toMatchObject({
      imported: 1,
      errors: [{ profileId: p.id, message: "Google Sheet permission denied" }],
    });
    expect(repo.applications(q.id)).toHaveLength(1);
    expect(repo.applications(p.id)).toHaveLength(0);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
