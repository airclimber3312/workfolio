import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { applicationSchema, blankProfile } from "../../shared/career";
import { aiRequestSettings } from "../../shared/careerAIRequest";
import { careerNotificationsSchema, notificationFieldGroups, notificationFieldValues, renderCareerNotification } from "../../shared/careerNotifications";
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
    slack: { enabled: true, links: { enabled: true, message: "{{profile}} {{count}} {{jobs}}" } },
    pumble: { enabled: false, links: { enabled: true } },
  }, { slack, pumble });
  service.save(beta.id, { pumble: { enabled: true, sheet: { enabled: true, message: "{{profile}} {{update}} {{resume_url}}" } } }, { pumble });
  const job = { title: "Engineer", company: "Example", url: "https://example.com/job", date: "2026-11-25", resumeUrl: "https://example.com/resume", coverUrl: "" };
  service.publish(alpha.id, "links", "Adding job links", () => ({ jobs: [job] }));
  service.publish(alpha.id, "sheet", "Ignored");
  service.publish(beta.id, "links", "Ignored");
  service.publish(beta.id, "sheet", "Document links", () => ({ jobs: [job] }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls.map(([url, options]) => [url, JSON.parse(String(options?.body)).text])).toEqual([
    [slack, "Alpha 1 Engineer — Example"],
    [pumble, "Beta Document links https://example.com/resume"],
  ]);
});

it("sends custom test text to the saved destination without enabling automatic delivery", async () => {
  const { repo, service, request } = fixture();
  const profile = repo.saveProfile(blankProfile());
  service.save(profile.id, {}, { pumble });
  await expect(service.test(profile.id, "pumble", " \n ")).rejects.toThrow("Enter a test message");
  await service.test(profile.id, "pumble", "Checking the channel!\nFrom Workfolio.");
  const [url, options] = request.mock.calls[0];
  expect(url).toBe(pumble);
  expect(JSON.parse(String(options?.body))).toEqual({ text: "Checking the channel!\nFrom Workfolio." });
  expect(request).toHaveBeenCalledOnce();
  expect(service.read(profile.id).rules.pumble.enabled).toBe(false);
});

it("reveals only the saved webhook for the requested profile and provider without sending a message", () => {
  const { repo, service, request } = fixture();
  const first = repo.saveProfile(blankProfile());
  const second = repo.saveProfile(blankProfile());
  const otherSlack = slack.replace("test-secret", "other-secret");
  service.save(first.id, {}, { slack, pumble });
  service.save(second.id, {}, { slack: otherSlack });
  expect(service.savedWebhook(first.id, "slack")).toBe(slack);
  expect(service.savedWebhook(first.id, "pumble")).toBe(pumble);
  expect(service.savedWebhook(second.id, "slack")).toBe(otherSlack);
  expect(service.savedWebhook(second.id, "pumble")).toBeNull();
  service.save(first.id, {}, { pumble: null });
  expect(service.savedWebhook(first.id, "pumble")).toBeNull();
  expect(JSON.stringify(service.read(first.id))).not.toContain(slack);
  expect(request).not.toHaveBeenCalled();
});

it("preserves Pumble mention text as entered in test and automatic messages", async () => {
  const { repo, service, request } = fixture();
  const profile = repo.saveProfile(blankProfile());
  const id = "617b5787b139cf18de151347";
  const shorthand = "Hey <<@" + id + ">>.";
  const mention = "Hey <<@{{" + id + "}}>>.";
  const message = shorthand + " " + mention;
  service.save(profile.id, { pumble: { enabled: true, links: { enabled: true, message } } }, { pumble });
  service.publish(profile.id, "links", "Adding job links");
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(JSON.parse(String(request.mock.calls[0][1]?.body)).text).toBe(message);
  const other = repo.saveProfile(blankProfile());
  const otherHook = pumble.replace("test-secret", "test-two");
  service.save(other.id, {}, { pumble: otherHook });
  await service.test(other.id, "pumble", message);
  expect(JSON.parse(String(request.mock.calls[1][1]?.body)).text).toBe(message);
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

it("offers and delivers static template fields and inputs without generated output", async () => {
  const { repo, service, request } = fixture();
  const base = { ...blankProfile(), name: "Example Candidate", city: "Portland", templateFields: [{ key: "tagline", value: "Data engineer" }] };
  const settings = aiRequestSettings(base);
  const profile = repo.saveProfile({
    ...base,
    aiRequests: { ...settings, documents: { ...settings.documents, inputs: ["job.title", "job.salaryMin", "profile.ssn", "template.tagline"] } },
  });
  const groups = notificationFieldGroups(profile, "links");
  expect(groups.find(group => group.label === "Template fields")?.fields.map(field => field.key))
    .toEqual(expect.arrayContaining(["data.fullName", "data.tagline", "data.jobTitle"]));
  const fields = groups.flatMap(group => group.fields.map(field => field.key));
  expect(fields).not.toContain("data.techStack");
  expect(fields).not.toContain("job.salaryMin");
  const info = notificationFieldValues(profile, "profile");
  expect(info["data.tagline"]).toBe("Data engineer");
  expect(info).not.toHaveProperty(["data.jobTitle"]);
  expect(renderCareerNotification(
    "{{profile.name}} | {{data.city}} | {{template.tagline}} | {{data.tagline}} | {{job.title}}",
    notificationFieldValues(profile, "links"),
  )).toBe("Example Candidate | Portland | Data engineer | Data engineer |");
  const job = applicationSchema.parse({ id: randomUUID(), profileId: profile.id, title: "Platform Engineer", company: "Example", url: "https://example.com/job", date: "2026-11-25", salaryMin: 120000, createdAt: 1, updatedAt: 1 });
  service.save(profile.id, { slack: { enabled: true, links: {
    enabled: true,
    message: "{{job.title}} / {{data.fullName}} / {{template.tagline}} / {{data.jobTitle}}\n{{data.techStack}}{{data.highlights}}{{data.coverIntro}}{{profile.ssn}}{{job.salaryMin}}{{job.company}}",
  } } }, { slack });
  service.publish(profile.id, "links", "Adding job links", () => ({
    jobs: [job],
    variables: notificationFieldValues(profile, "links", job),
  }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(JSON.parse(String(request.mock.calls[0][1]?.body)).text).toBe(
    "Platform Engineer / Example Candidate / Data engineer / Platform Engineer",
  );
});

it("updates the original default messages while preserving customized legacy messages", () => {
  const rules = careerNotificationsSchema.parse({
    slack: { documents: { enabled: true, message: "Resume and cover letter generation finished for {{profile.name}}." }, sheet: { message: "{{profile}} updated Google Sheets ({{update}}).\n{{jobs}}\n{{sheet_url}}" } },
    pumble: { documents: { enabled: true, message: "Your resume is ready." }, sheet: { message: "My resume URL is {{resume_url}}" } },
  });
  expect(rules.slack.sheet.message).toBe("Google Sheets updated for {{profile.name}}.");
  expect(rules.pumble.sheet.message).toBe("My resume URL is {{resume_url}}");
  expect(rules.slack.links).toEqual({ enabled: true, message: "Workfolio is adding job links for {{profile.name}}." });
  expect(rules.pumble.links).toEqual({ enabled: false, message: "Your resume is ready." });
  expect(rules.pumble).not.toHaveProperty("documents");
});
