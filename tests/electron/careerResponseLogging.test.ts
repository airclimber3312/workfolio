import { it, expect, vi, afterEach } from "vitest";
vi.mock("electron", () => ({
  safeStorage: {},
  dialog: {},
  clipboard: {},
  shell: {},
  BrowserWindow: class {},
}));
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { careerResponseLogger } from "../../electron/features/career/responseLog";
import { generationControl } from "../../electron/features/career/generationControl";
import { generateSalary } from "../../electron/features/career/poe";
import { profileSchema, applicationSchema } from "../../shared/career";
afterEach(() => vi.unstubAllGlobals());
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-response-log-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  const p = repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Example",
        createdAt: 1,
        updatedAt: 1,
      }),
    ),
    a = repo.saveApplication(
      applicationSchema.parse({
        id: randomUUID(),
        profileId: p.id,
        title: "Engineer",
        date: "2026-10-26",
        company: "Example Company",
        url: "https://example.com/job",
        description: "Verified posting",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
  const emitted: string[] = [],
    logger = careerResponseLogger(repo, (message) => {
      emitted.push(message);
    });
  const run = () =>
    generationControl.run(
      {
        signal: new AbortController().signal,
        logResponse: (body, status) =>
          logger(p.id, a.id, "salary", 1, body, status),
      },
      () => generateSalary("private-test-key", "model", p, a),
    );
  const file = path.join(root, "logs", "ai-responses.jsonl");
  return {
    db,
    repo,
    p,
    a,
    root,
    emitted,
    logger,
    run,
    file,
    close() {
      db.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
const success = {
  status: "Done",
  data: {
    found: true,
    isEstimated: false,
    isRange: true,
    currency: "$",
    minAnnualK: 150,
    maxAnnualK: 180,
    explanation: "Final bid expectation",
  },
};
const reply = (content: unknown) =>
  JSON.stringify({
    id: "provider-response",
    usage: { total_tokens: 123 },
    choices: [
      {
        message: {
          content:
            typeof content === "string" ? content : JSON.stringify(content),
        },
      },
    ],
  });
it("logs all provider outcomes only while the response checkbox is enabled", async () => {
  const f = fixture();
  try {
    let body = reply(success),
      status = 200;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status })),
    );
    await f.run();
    expect(f.emitted).toHaveLength(0);
    expect(fs.existsSync(f.file)).toBe(false);
    f.db.setSettings({ logAiResponses: true });
    await f.run();
    body = reply({ status: "Not Valid", data: {}, reason: "EUR-only job" });
    await expect(f.run()).rejects.toMatchObject({ code: "CAREER_NOT_VALID" });
    body = reply('{"incomplete":');
    await expect(f.run()).rejects.toMatchObject({ code: "INVALID_MODEL_JSON" });
    body = JSON.stringify({
      error: { message: "Rate limited private-test-key", code: 429 },
    });
    status = 429;
    await expect(f.run()).rejects.toMatchObject({ status: 429 });
    const entries = fs
      .readFileSync(f.file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(entries).toHaveLength(4);
    expect(entries.map((entry) => entry.httpStatus)).toEqual([
      200, 200, 200, 429,
    ]);
    expect(entries[0].response.usage.total_tokens).toBe(123);
    expect(entries[1].response.choices[0].message.content).toContain(
      "Not Valid",
    );
    expect(entries[2].response.choices[0].message.content).toBe(
      '{"incomplete":',
    );
    expect(entries[3].response.error.code).toBe(429);
    expect(entries[3].response.error.message).toContain("[redacted]");
    expect(f.emitted.join("\n")).not.toContain("private-test-key");
    f.db.setSettings({ logAiResponses: false });
    body = reply(success);
    status = 200;
    await f.run();
    expect(fs.readFileSync(f.file, "utf8").trim().split("\n")).toHaveLength(4);
  } finally {
    f.close();
  }
});
it("keeps complete large replies in the file and splits regular log entries below the UI limit", async () => {
  const f = fixture();
  try {
    f.db.setSettings({ logAiResponses: true });
    const body = JSON.stringify({
      large: "x".repeat(70000),
      usage: { total_tokens: 123 },
    });
    await f.logger(f.p.id, f.a.id, "documents", 2, body, 200);
    expect(
      JSON.parse(fs.readFileSync(f.file, "utf8")).response.large,
    ).toHaveLength(70000);
    expect(f.emitted.length).toBeGreaterThan(1);
    expect(f.emitted.every((message) => message.length < 30000)).toBe(true);
  } finally {
    f.close();
  }
});
it("logging failures never turn a valid generation into a failure", async () => {
  const f = fixture();
  try {
    f.db.setSettings({ logAiResponses: true });
    fs.writeFileSync(path.join(f.root, "logs"), "Not a directory");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(reply(success))),
    );
    await expect(f.run()).resolves.toMatchObject({ min: 150000, max: 180000 });
  } finally {
    f.close();
  }
});
