import { expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { interviewJobContext, interviewResumeText } from "../../electron/features/career/reminderData";
import { applicationSchema, documentSchema, profileSchema } from "../../shared/career";

function fixture(run: (repo: CareerRepository, profileId: string, applicationId: string) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workfolio-interview-context-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: value => value, open: value => value });
  try {
    const profile = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Candidate", createdAt: 1, updatedAt: 1 }));
    const job = repo.saveApplication(applicationSchema.parse({ id: randomUUID(), profileId: profile.id, title: "Engineer", company: "Example", description: "Build React applications.", url: "https://example.com/jobs/engineer", date: "2026-11-03", createdAt: 1, updatedAt: 1 }));
    run(repo, profile.id, job.id);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
}

it("loads the latest nonempty resume for the linked job as text, along with its cached JD", () => fixture((repo, profileId, applicationId) => {
  repo.saveApplication({ ...repo.application(profileId, applicationId), resumeUrl: "https://example.com/resume", salaryText: "$140k - $170k", stack: "React" });
  for (const [createdAt, resumeHtml] of [[1, "<p>Old version</p>"], [2, "<html><head><style>body{color:red}</style><title>Internal title</title></head><body><h1>Candidate</h1><h4>Experience</h4><p>React &amp; TypeScript at Example</p><script>doNotCopy()</script></body></html>"], [3, ""]] as const) {
    repo.saveDocument(documentSchema.parse({ id: randomUUID(), profileId, applicationId, createdAt, model: "test", result: {}, resumeHtml, coverHtml: "" }));
  }
  const context = interviewJobContext(repo, profileId, applicationId);
  expect(context.resumeText).toBe("Candidate\n\nExperience\n\nReact & TypeScript at Example");
  expect(context.resumeText).not.toMatch(/<|color:red|doNotCopy|Internal title|Old version/);
  expect(context.jobDescription).toBe("Build React applications.");
  expect(context.jobUrl).toBe("https://example.com/jobs/engineer");
  expect(context.resumeTruncated).toBe(false);
  expect(context.resumeStack).toBe("React");
  expect(context.resumeUrl).toBe("https://example.com/resume");
  expect(context.salaryExpectation).toBe("$140k - $170k");
}));

it("does not expose another profile's resume or job description", () => fixture((repo, profileId, applicationId) => {
  repo.saveDocument(documentSchema.parse({ id: randomUUID(), profileId, applicationId, createdAt: 1, model: "test", result: {}, resumeHtml: "<p>Private to this profile</p>", coverHtml: "" }));
  const other = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Other", createdAt: 1, updatedAt: 1 }));
  expect(interviewJobContext(repo, other.id, applicationId)).toEqual({ resumeText: "", jobDescription: "", jobUrl: "", resumeTruncated: false, resumeUrl: "", resumeStack: "", salaryExpectation: "" });
}));

it("keeps table cells separate and allows jobs with no generated resume", () => {
  expect(interviewResumeText("<table><tr><td>React</td><td>TypeScript</td></tr></table>")).toBe("React TypeScript");
  fixture((repo, profileId, applicationId) => {
    const context = interviewJobContext(repo, profileId, applicationId);
    expect(context.resumeText).toBe("");
    expect(context.jobDescription).toBe("Build React applications.");
  });
});
