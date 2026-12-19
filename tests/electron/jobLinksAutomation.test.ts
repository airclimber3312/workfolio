import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it, vi } from "vitest";
import { registerJobLinksAutomation } from "../../electron/features/career/jobLinksAutomation";
import { startJobLinksMcp } from "../../electron/features/career/jobLinksMcp";
import { jobLinksSourceSchema, readSourceJobRows, sourceJobHeaders } from "../../electron/features/career/jobLinksSource";
import { CareerRepository } from "../../electron/features/career/repository";
import { importLogRows, parseTsv, serializeTsv } from "../../electron/features/career/tabular";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { profileSchema } from "../../shared/career";

it("reads B:F from the requested source tab and preserves clipboard fields and labeled hyperlinks", async () => {
  const source = jobLinksSourceSchema.parse({ sheet: "https://docs.google.com/spreadsheets/d/intake/edit#gid=15" });
  const cell = (formattedValue: string) => ({ formattedValue });
  const request = vi.fn().mockResolvedValueOnce({ sheets: [
    { properties: { sheetId: 0, title: "Other", gridProperties: { rowCount: 10, columnCount: 6 } } },
    { properties: { sheetId: 15, title: "Team's jobs", gridProperties: { rowCount: 4, columnCount: 6 } } },
  ] }).mockResolvedValueOnce({ sheets: [{ data: [{ rowData: [
    { values: sourceJobHeaders.map(cell) },
    { values: [cell("Software Engineer"), cell("Example Co"), { hyperlink: "https://jobs.example/1?utm_source=sheet" }, cell("Line 1\nLine 2"), cell("React")] },
    { values: [cell("Duplicate"), cell("Example Co"), cell("https://jobs.example/1")] },
    { values: [cell("Excluded"), cell("Example Co"), { ...cell("https://jobs.example/2"), effectiveFormat: { textFormat: { strikethrough: true } } }] },
  ] }] }] });
  const rows = await readSourceJobRows(source, request);
  expect(new URL(request.mock.calls[1][0]).searchParams.get("ranges")).toBe("'Team''s jobs'!B1:F4");
  const clipboard = parseTsv(serializeTsv([sourceJobHeaders, ...rows]));
  expect(importLogRows(randomUUID(), clipboard, [], {
    inferColumns: true, forceDate: true, preserveRows: true, date: "2026-12-20",
  })).toMatchObject([{
    title: "Software Engineer", company: "Example Co", url: "https://jobs.example/1?utm_source=sheet",
    description: "Line 1\nLine 2", stack: "React", date: "2026-12-20",
  }, { title: "Duplicate", url: "https://jobs.example/1", date: "2026-12-20" }]);
});

it("reads source links beyond the first 100 rows and handles oversized range responses", async () => {
  const source = jobLinksSourceSchema.parse({ sheet: "source", tab: "Jobs" });
  const request = vi.fn(async (url: string) => {
    const range = new URL(url).searchParams.get("ranges");
    if (!range) return { sheets: [{ properties: { title: "Jobs", gridProperties: { rowCount: 202, columnCount: 6 } } }] };
    const [, first, last] = /!B(\d+):F(\d+)$/.exec(range)!.map(Number);
    if (first === 1 && last === 202) throw new Error("API response exceeds limit");
    return { sheets: [{ data: [{ rowData: Array.from({ length: last - first + 1 }, (_, i) => ({
      values: [{}, {}, { formattedValue: "https://jobs.example/" + (first + i) }],
    })) }] }] };
  });
  const rows = await readSourceJobRows(source, request);
  expect(rows).toHaveLength(202);
  expect(rows.at(-1)?.[2]).toBe("https://jobs.example/202");
  expect(request).toHaveBeenCalledTimes(4);
});

it("runs daily routes once after the configured time and retries generation without reimporting rows", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-job-links-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db);
  const handlers = new Map<string, (...args: any[]) => any>();
  try {
    const profile = repo.saveProfile(profileSchema.parse({
      id: randomUUID(), name: "Engineer", sheetId: "destination", timezone: "America/Los_Angeles", status: "Active", createdAt: 1, updatedAt: 1,
    }));
    const first = ["Developer", "Example", "https://jobs.example/1", "Work", "React"];
    const second = ["Engineer", "Example", "https://jobs.example/2", "Work", "Node"];
    const readRows = vi.fn().mockResolvedValue([first]);
    const importRows = vi.fn().mockResolvedValue({ imported: 1 });
    const queueWorkflow = vi.fn().mockImplementationOnce(() => { throw new Error("Workflow busy"); });
    let now = Date.parse("2026-12-20T15:55:00Z");
    const register = () => registerJobLinksAutomation((name, handler) => handlers.set(name, handler), repo, {
      readRows, importRows, queueWorkflow, log: () => {}, clock: () => now,
    });
    register();
    const invoke = (key: string, ...args: unknown[]) => handlers.get("career:mcp:" + key)!(...args);
    invoke("save-route", profile.id, { time: "08:00", source: { sheet: "source", runWorkflow: true } });
    await invoke("run-due");
    expect(readRows).not.toHaveBeenCalled();
    now += 5 * 60000;
    await invoke("run-due");
    expect(importRows).toHaveBeenCalledWith(profile.id, "destination", [first], "2026-12-20");
    expect(invoke("profiles")[0].jobLinksRoute).toMatchObject({ knownLinks: 1, pendingWorkflowDate: "2026-12-20" });
    register();
    now += 15 * 60000;
    await invoke("run-due");
    expect(queueWorkflow).toHaveBeenLastCalledWith(profile.id, "2026-12-20");
    expect(importRows).toHaveBeenCalledTimes(1);
    await invoke("run-due");
    await invoke("run-due");
    expect(readRows).toHaveBeenCalledTimes(2);
    readRows.mockResolvedValue([first, second]);
    importRows.mockResolvedValueOnce({ imported: 2 });
    expect(invoke("run-route", profile.id, "2026-12-19")).toMatchObject({ status: "Queued", date: "2026-12-19" });
    await vi.waitFor(() => expect(invoke("profiles")[0].jobLinksRoute).toMatchObject({
      importStatus: "Completed", lastResult: { imported: 2, previouslySeen: 0 },
    }));
    expect(importRows).toHaveBeenLastCalledWith(profile.id, "destination", [first, second], "2026-12-19");

    // A second manual copy sends the same rows again after the preceding run finishes.
    importRows.mockResolvedValueOnce({ imported: 2 });
    invoke("run-route", profile.id, "2026-12-19");
    await vi.waitFor(() => expect(invoke("profiles")[0].jobLinksRoute).toMatchObject({
      importStatus: "Completed", lastResult: { imported: 2, previouslySeen: 0 },
    }));
    expect(importRows).toHaveBeenLastCalledWith(profile.id, "destination", [first, second], "2026-12-19");
    invoke("pause-route", profile.id);
    now += 86400000;
    await invoke("run-due");
    expect(importRows).toHaveBeenCalledTimes(3);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("acknowledges multiple imports immediately and records profile outcomes independently", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-parallel-job-links-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db);
  const handlers = new Map<string, (...args: any[]) => any>();
  let finishFirst!: (rows: import("../../electron/features/career/jobLinksSource").SourceJobRow[]) => void;
  let finishSecond!: (rows: []) => void;
  let failSecond!: (error: Error) => void;
  const first = new Promise<import("../../electron/features/career/jobLinksSource").SourceJobRow[]>(resolve => { finishFirst = resolve; });
  const second = new Promise<[]>((resolve, reject) => { finishSecond = resolve; failSecond = reject; });
  try {
    const a = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "A", sheetId: "dest_a", status: "Active", createdAt: 1, updatedAt: 1 }));
    const b = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "B", sheetId: "dest_b", status: "Active", createdAt: 2, updatedAt: 2 }));
    const readRows = vi.fn((id: string) => id === a.id ? first : second);
    const queueWorkflow = vi.fn();
    const automation = registerJobLinksAutomation((name, handler) => handlers.set(name, handler), repo, {
      readRows, importRows: vi.fn().mockResolvedValue({ imported: 1 }), queueWorkflow, log: vi.fn(),
    });
    const invoke = (key: string, ...args: unknown[]) => handlers.get("career:mcp:" + key)!(...args);
    for (const profile of [a, b]) invoke("save-route", profile.id, { time: null, source: { sheet: "source" } });
    const result = invoke("run-routes", [a.id, b.id, a.id], "2026-12-19");
    expect(result.imports.map((item: { status: string }) => item.status)).toEqual(["Queued", "Queued"]);
    expect(readRows).toHaveBeenCalledTimes(2);
    expect(automation.busy()).toBe(true);
    finishFirst([["Developer", "Example", "https://jobs.example/1", "Work", "React"]]);
    await vi.waitFor(() => expect(invoke("profiles")[0].jobLinksRoute).toMatchObject({
      importStatus: "Running",
      lastResult: { date: "2026-12-19", imported: 1, workflowQueued: false },
    }));
    expect(queueWorkflow).not.toHaveBeenCalled();
    failSecond(new Error("Google Sheets HTTP 403"));
    await vi.waitFor(() => expect(invoke("profiles").map((item: any) => item.jobLinksRoute.importStatus)).toEqual(["Completed", "Failed"]));
    expect(invoke("profiles")[1].jobLinksRoute.lastError).toBe("Read source spreadsheet. Google Sheets HTTP 403");
    expect(queueWorkflow).toHaveBeenCalledWith(a.id, "2026-12-19");
    expect(automation.busy()).toBe(false);
  } finally {
    finishFirst([]);
    finishSecond([]);
    await Promise.allSettled([first, second]);
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("queues requests behind a busy profile and resumes each import without another request", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-waiting-job-links-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db);
  const handlers = new Map<string, (...args: any[]) => any>();
  type Rows = import("../../electron/features/career/jobLinksSource").SourceJobRow[];
  let finishFirst!: (rows: Rows) => void;
  const first = new Promise<Rows>(resolve => { finishFirst = resolve; });
  const rows: Rows = [["Developer", "Example", "https://jobs.example/1", "Work", "React"]];
  try {
    const profile = repo.saveProfile(profileSchema.parse({
      id: randomUUID(), name: "Engineer", sheetId: "destination", status: "Active", createdAt: 1, updatedAt: 1,
    }));
    const profileBusy = vi.fn(() => true);
    const readRows = vi.fn().mockResolvedValue(rows).mockReturnValueOnce(first);
    const importRows = vi.fn().mockResolvedValue({ imported: 1 });
    const queueWorkflow = vi.fn(() => profileBusy.mockReturnValue(true));
    const register = () => registerJobLinksAutomation((name, handler) => handlers.set(name, handler), repo, {
      profileBusy, readRows, importRows, queueWorkflow, log: vi.fn(),
    });
    register();
    const invoke = (key: string, ...args: unknown[]) => handlers.get("career:mcp:" + key)!(...args);
    const enqueue = (date: string) => invoke("run-route", profile.id, date);
    const status = () => invoke("profiles")[0].jobLinksRoute;
    invoke("save-route", profile.id, { time: null, source: { sheet: "source" } });
    expect(enqueue("2026-12-19")).toMatchObject({ status: "Queued", waitingForProfile: true });
    expect(status()).toMatchObject({ importStatus: "Queued", queuedDates: ["2026-12-19"] });
    await invoke("run-due");
    expect(readRows).not.toHaveBeenCalled();

    register();
    profileBusy.mockReturnValue(false);
    const current = invoke("run-due");
    expect(status()).toMatchObject({ importStatus: "Running", runningDate: "2026-12-19" });
    expect(enqueue("2026-12-20")).toMatchObject({ status: "Queued", waitingForProfile: true });
    enqueue("2026-12-20");
    expect(status().queuedDates).toEqual(["2026-12-20"]);
    expect(readRows).toHaveBeenCalledTimes(1);
    finishFirst(rows);
    await current;
    expect(status()).toMatchObject({ importStatus: "Queued", queuedDate: "2026-12-20" });
    expect(importRows).toHaveBeenCalledTimes(1);

    profileBusy.mockReturnValue(false);
    await invoke("run-due");
    expect(status()).toMatchObject({ importStatus: "Completed", queuedDates: [], lastResult: { date: "2026-12-20" } });
    expect(importRows.mock.calls.map(args => args[3])).toEqual(["2026-12-19", "2026-12-20"]);
  } finally {
    finishFirst([]);
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("accepts authenticated MCP clients on loopback and exposes only the route tools", async () => {
  const token = randomUUID().replaceAll("-", "");
  const invoke = vi.fn().mockResolvedValue([{ name: "Engineer" }]);
  const server = startJobLinksMcp({ port: 0, token, version: "1.0.0", invoke });
  const client = new Client({ name: "workfolio-test", version: "1.0.0" });
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected loopback address.");
    const url = new URL("http://127.0.0.1:" + address.port + "/mcp");
    expect((await fetch(url, { method: "POST" })).status).toBe(401);
    expect((await fetch(url, { method: "POST", headers: { Origin: "https://example.com" } })).status).toBe(403);
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { "X-Workfolio-MCP-Token": token } } }));
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual([
      "list_job_link_profiles", "import_profile_job_links_now", "import_job_links_for_profiles_now", "save_job_links_route", "pause_daily_job_links",
    ]);
    expect((await client.callTool({ name: "list_job_link_profiles" })).structuredContent).toEqual({ profiles: [{ name: "Engineer" }] });
    const id = randomUUID();
    await client.callTool({ name: "save_job_links_route", arguments: { profileId: id, source: { sheet: "source", runWorkflow: true }, time: "08:00" } });
    expect(invoke).toHaveBeenLastCalledWith("save-route", id, { source: { sheet: "source", runWorkflow: true }, time: "08:00" });
  } finally {
    await client.close();
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  }
});
