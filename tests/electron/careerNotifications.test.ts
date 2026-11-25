import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { applicationSchema, blankProfile } from "../../shared/career";
import { aiRequestSettings } from "../../shared/careerAIRequest";
import { careerNotificationsSchema, notificationFieldGroups, notificationFieldValues } from "../../shared/careerNotifications";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { careerBackup, restoreCareer } from "../../electron/features/career/backup";
import { CareerNotificationsService, notificationWebhook } from "../../electron/features/career/notifications";

const slack = "https://hooks.slack.com/services/T001/B001/test-secret";
const pumble = "https://api.pumble.com/workspaces/001/incomingWebhooks/postMessage/test-secret";
const fixtures: { db: WorkspaceDatabase; root: string }[] = [];
afterEach(() => {
  for (const { db, root } of fixtures.splice(0)) {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workfolio-notify-"));
  const db = new WorkspaceDatabase(root);
  fixtures.push({ db, root });
  const repo = new CareerRepository(db, {
    seal: value => Buffer.from(value).toString("base64"),
    open: value => Buffer.from(value, "base64").toString(),
  });
  const request = vi.fn<typeof fetch>(async () => new Response("ok"));
  const log = vi.fn();
  const service = new CareerNotificationsService(repo, log, request);
  return { db, repo, request, service, log };
}

it("routes each enabled event to its profile's webhook and renders only configured variables", async () => {
  const { repo, service, request } = fixture();
  const alpha = repo.saveProfile({ ...blankProfile(), name: "Alpha", label: "Alpha" });
  const beta = repo.saveProfile({ ...blankProfile(), name: "Beta", label: "Beta" });
  service.save(alpha.id, {
    slack: { enabled: true, documents: { enabled: true, message: "{{profile}} {{count}} {{prompt}} {{resume_template}} {{jobs}}" } },
    pumble: { enabled: false, documents: { enabled: true } },
  }, { slack, pumble });
  service.save(beta.id, { pumble: { enabled: true, sheet: { enabled: true, message: "{{profile}} {{update}} {{resume_url}}" } } }, { pumble });
  const job = { title: "Engineer", company: "Example", url: "https://example.com/job", date: "2026-11-25", resumeUrl: "https://example.com/resume", coverUrl: "" };
  service.publish(alpha.id, "documents", "Documents saved", () => ({
    jobs: [job], variables: { prompt: "Engineering prompt", resume_template: "Resume v2", prompt_text: "Private configured instructions" },
  }));
  service.publish(alpha.id, "sheet", "Ignored");
  service.publish(beta.id, "documents", "Ignored");
  service.publish(beta.id, "sheet", "Document links", () => ({ jobs: [job] }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls.map(([url, options]) => [url, JSON.parse(String(options?.body)).text])).toEqual([
    [slack, "Alpha 1 Engineering prompt Resume v2 Engineer — Example"],
    [pumble, "Beta Document links https://example.com/resume"],
  ]);
});

it("keeps webhook credentials outside profile data and backups and saves rule changes atomically", async () => {
  const { db, repo, service, request } = fixture();
  const profile = repo.saveProfile(blankProfile());
  const rules = careerNotificationsSchema.parse({ slack: { enabled: true, sheet: { enabled: true, message: "My update" } } });
  expect(() => service.save(profile.id, rules, {})).toThrow("webhook URL");
  expect(() => service.save(profile.id, rules, { slack, pumble: "https://example.com" })).toThrow("valid Pumble");
  expect(service.read(profile.id).connected).toEqual({ slack: false, pumble: false });
  service.save(profile.id, rules, { slack });
  const backup = careerBackup(db);
  expect(backup.notifications[profile.id]).toEqual(rules);
  expect(JSON.stringify(backup)).not.toContain("test-secret");
  expect(JSON.stringify(service.read(profile.id))).not.toContain("test-secret");
  const restored = fixture();
  restoreCareer(restored.db, backup);
  expect(restored.service.read(profile.id)).toEqual({ rules, connected: { slack: false, pumble: false } });
  const disabled = { ...rules, slack: { ...rules.slack, enabled: false } };
  service.save(profile.id, disabled, { slack: null });
  service.publish(profile.id, "sheet", "Ignored");
  expect(request).not.toHaveBeenCalled();
  expect(service.read(profile.id).connected.slack).toBe(false);
  repo.deleteProfile(profile.id);
  expect(careerBackup(db).notifications).toEqual({});
});

it("validates provider URLs and keeps webhook and response details out of delivery errors", async () => {
  const { repo, service, request, log } = fixture();
  const profile = repo.saveProfile(blankProfile());
  for (const invalid of [slack.replace("https:", "http:"), slack.replace(".com", ".com.example.org"), slack + "?token=hidden", pumble])
    expect(() => notificationWebhook("slack", invalid)).toThrow("valid Slack");
  service.save(profile.id, { slack: { enabled: true, sheet: { enabled: true } } }, { slack });
  request.mockResolvedValueOnce(new Response("Provider detail: " + slack, { status: 403 }));
  service.publish(profile.id, "sheet", "Results saved");
  await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining("HTTP 403")));
  expect(JSON.stringify(log.mock.calls)).not.toContain("test-secret");
});

it("skips an automatic message if the destination is disconnected before it can send", async () => {
  const { repo, service, request } = fixture();
  const profile = repo.saveProfile(blankProfile());
  service.save(profile.id, { pumble: { enabled: true, profile: { enabled: true } } }, { pumble });
  service.publish(profile.id, "profile", "Info saved");
  service.save(profile.id, {}, { pumble: null });
  await new Promise(resolve => setImmediate(resolve));
  expect(request).not.toHaveBeenCalled();
});

it("offers actual prompt inputs and template fields and resolves them in a delivered message", async () => {
  const { repo, service, request } = fixture();
  const base = { ...blankProfile(), name: "Example Candidate", city: "Portland", templateFields: [{ key: "tagline", value: "Data engineer" }] };
  const settings = aiRequestSettings(base);
  const profile = repo.saveProfile({
    ...base,
    aiRequests: { ...settings, documents: { ...settings.documents, inputs: ["job.title", "profile.ssn", "template.tagline"] } },
  });
  const templates = {
    resume: "<h1>{{data.fullName}}</h1><p>{{data.tagline}}</p>{{#each data.highlights}}{{this}}{{/each}}",
    cover: "<h1>{{data.fullName}}</h1><p>{{data.coverIntro}}</p>",
  };
  const fields = notificationFieldGroups(profile, templates, "documents").flatMap(group => group.fields.map(field => field.key));
  expect(fields).toEqual(["profile.name", "job.title", "template.tagline", "data.fullName", "data.tagline", "data.highlights", "data.coverIntro"]);
  expect(notificationFieldGroups(profile, templates, "profile").flatMap(group => group.fields.map(field => field.key))).toEqual(["profile.name"]);
  const job = applicationSchema.parse({ id: randomUUID(), profileId: profile.id, title: "Platform Engineer", company: "Example", url: "https://example.com/job", date: "2026-11-25", createdAt: 1, updatedAt: 1 });
  service.save(profile.id, { slack: { enabled: true, documents: {
    enabled: true,
    message: "{{job.title}} / {{data.fullName}} / {{template.tagline}} / {{data.highlights}} / {{data.coverIntro}} / {{profile.ssn}} / {{job.company}}",
  } } }, { slack });
  service.publish(profile.id, "documents", "Documents saved", () => ({
    jobs: [job],
    variables: notificationFieldValues(profile, templates, "documents", job, {
      fullName: "Generated name ignored", highlights: ["Built a pipeline", "Improved uptime"], coverIntro: "Dear hiring team",
    }),
  }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(JSON.parse(String(request.mock.calls[0][1]?.body)).text).toBe(
    "Platform Engineer / Example Candidate / Data engineer / Built a pipeline\nImproved uptime / Dear hiring team /  /",
  );
});

it("updates the original default messages while preserving customized legacy messages", () => {
  const rules = careerNotificationsSchema.parse({
    slack: { sheet: { message: "{{profile}} updated Google Sheets ({{update}}).\n{{jobs}}\n{{sheet_url}}" } },
    pumble: { sheet: { message: "My resume URL is {{resume_url}}" } },
  });
  expect(rules.slack.sheet.message).toBe("Google Sheets updated for {{profile.name}}.");
  expect(rules.pumble.sheet.message).toBe("My resume URL is {{resume_url}}");
});
