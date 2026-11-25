import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository, osCipher } from "../../electron/features/career/repository";
import { GenerationSheetProtection } from "../../electron/features/career/sheetProtection";
import { CareerGoogle } from "../../electron/features/career/google";
import { NativeCareerSheets } from "../../electron/features/career/nativeSheets";
import { registerCareer } from "../../electron/features/career/register";
import { applicationSchema, profileSchema } from "../../shared/career";
const cleanup: (() => void)[] = [];
afterEach(() => { for (const close of cleanup.splice(0)) close(); });
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sheet-protection-"));
  const db = new WorkspaceDatabase(root), repo = new CareerRepository(db, { seal: s => s, open: s => s });
  cleanup.push(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const p = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Example", sheetId: "sheet-one", createdAt: 1, updatedAt: 1 }));
  repo.setSecret("google-service-account", JSON.stringify({ client_email: "service@example.iam.gserviceaccount.com" }));
  const sheets: any[] = [
    { properties: { sheetId: 1, title: "Links" }, protectedRanges: [{ protectedRangeId: 7, description: "User protection", range: {sheetId:1, startRowIndex:0, endRowIndex:1} }] },
    { properties: { sheetId: 2, title: "Info" }, protectedRanges: [] },
    { properties: { sheetId: 3, title: "_Workfolio_Index" }, protectedRanges: [] },
    { properties: { sheetId: 4, title: "Overview" }, protectedRanges: [{protectedRangeId:9,description:"User Overview protection",range:{sheetId:4}}] },
    { properties: { sheetId: 5, title: "Blacklist" }, protectedRanges: [] },
    { properties: { sheetId: 6, title: "Links - old" }, protectedRanges: [] },
  ];
  const state = { lostResponse: false, failDelete: false };
  const request = vi.fn(async (_id: string, _url: string, method = "GET", body?: any) => {
    if (method === "GET") return { sheets: structuredClone(sheets) };
    for (const operation of body.requests) {
      if (operation.addProtectedRange) {
        const range = structuredClone(operation.addProtectedRange.protectedRange);
        sheets.find(s => s.properties.sheetId === range.range.sheetId).protectedRanges.push(range);
      }
      if (operation.deleteProtectedRange) {
        if (state.failDelete) throw new Error("Temporary API failure");
        for (const sheet of sheets) sheet.protectedRanges = sheet.protectedRanges.filter((r: any) => r.protectedRangeId !== operation.deleteProtectedRange.protectedRangeId);
      }
    }
    if (state.lostResponse && body.requests.some((r: any) => r.addProtectedRange)) throw new Error("Response lost after write");
    return {};
  });
  return { repo, p, sheets, request, state, manager: new GenerationSheetProtection(repo, { request } as any) };
}
it("is opt-in, protects only Links for the service account, and preserves existing restrictions", async () => {
  const f = fixture();
  await f.manager.acquire(f.p.id);
  expect(f.request).not.toHaveBeenCalled();
  f.repo.saveConfig({ model: "", lockSheetsDuringGeneration: true });
  await Promise.all([f.manager.acquire(f.p.id), f.manager.acquire(f.p.id)]);
  const writes = f.request.mock.calls.filter(c => c[2] === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0][3].requests).toHaveLength(1);
  expect(writes[0][3].requests[0].addProtectedRange.protectedRange).toMatchObject({
    range: { sheetId: 1 }, warningOnly: false,
    editors: { users: ["service@example.iam.gserviceaccount.com"], groups: [], domainUsersCanEdit: false },
  });
  const duplicate = f.repo.saveProfile(profileSchema.parse({ ...f.p, id: randomUUID() }));
  await f.manager.acquire(duplicate.id);
  expect(f.request.mock.calls.filter(c => c[2] === "POST")).toHaveLength(1);
  await f.manager.releaseAll();
  expect(f.sheets[0].protectedRanges).toEqual([{ protectedRangeId: 7, description: "User protection", range: {sheetId:1, startRowIndex:0, endRowIndex:1} }]);
  expect(f.sheets[1].protectedRanges).toEqual([]);
  expect(f.sheets[2].protectedRanges).toEqual([]);
  expect(f.sheets[3].protectedRanges).toEqual([{protectedRangeId:9,description:"User Overview protection",range:{sheetId:4}}]);
  expect(f.sheets[4].protectedRanges).toEqual([]);
  expect(f.sheets[5].protectedRanges).toEqual([]);
});
it("releases an existing temporary lock and does not reacquire it after opting out", async () => {
  const f = fixture();
  f.repo.saveConfig({ generationProtectionByProfile: { [f.p.id]: true } });
  await f.manager.acquire(f.p.id);
  expect(f.sheets[0].protectedRanges).toHaveLength(2);
  f.repo.saveConfig({ generationProtectionByProfile: { [f.p.id]: false } });
  await f.manager.release(f.p.id);
  f.request.mockClear();
  await f.manager.acquire(f.p.id);
  expect(f.request).not.toHaveBeenCalled();
  expect(f.sheets[0].protectedRanges).toHaveLength(1);
});
it("toggles the actual temporary lock while document text is syncing", async () => {
  const f = fixture();
  const app = f.repo.saveApplication(applicationSchema.parse({
    id: randomUUID(), profileId: f.p.id, title: "Engineer", company: "Example",
    url: "https://example.com/job", date: "2026-10-24", sheetTab: "Links",
    sheetRow: 2, createdAt: 1, updatedAt: 1,
  }));
  f.repo.db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?)")
    .run("native-sheet:" + f.p.id, JSON.stringify({ sourceSheetId: f.p.sheetId, applicationIds: [app.id] }));
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const handlers = new Map<string, Function>();
  const open = vi.spyOn(osCipher, "open").mockImplementation(value => value);
  const request = vi.spyOn(CareerGoogle.prototype, "request").mockImplementation(f.request);
  const update = vi.spyOn(NativeCareerSheets.prototype, "updateApplications").mockResolvedValue(undefined);
  const fill = vi.spyOn(NativeCareerSheets.prototype, "fillDocumentContents").mockImplementation(() => gate);
  try {
    registerCareer((key, handler) => handlers.set(key, handler), f.repo.db, () => null as any);
    handlers.get("career:batch:start")!("contents", [f.p.id], [app.id]);
    await vi.waitFor(() => expect(fill).toHaveBeenCalledTimes(1));
    expect(f.sheets[0].protectedRanges).toHaveLength(1);

    const save = handlers.get("career:generation-lock:save")!;
    await save(true, [f.p.id]);
    expect(f.sheets[0].protectedRanges).toHaveLength(2);
    await save(false, [f.p.id]);
    expect(f.sheets[0].protectedRanges).toHaveLength(1);
    expect(handlers.get("career:batch:snapshot")!().running).toBe(true);
  } finally {
    finish();
    try {
      await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")?.().running).not.toBe(true));
    } finally {
      open.mockRestore();
      request.mockRestore();
      update.mockRestore();
      fill.mockRestore();
    }
  }
});

it("uses a profile override independently of the default for other profiles", async () => {
  const f = fixture();
  const other = f.repo.saveProfile(profileSchema.parse({ ...f.p, id: randomUUID(), sheetId: "sheet-two" }));
  f.repo.saveConfig({
    lockSheetsDuringGeneration: true,
    generationProtectionByProfile: { [f.p.id]: false },
  });
  await f.manager.acquire(f.p.id);
  expect(f.request).not.toHaveBeenCalled();
  await f.manager.acquire(other.id);
  expect(f.request.mock.calls.filter(call => call[2] === "POST").map(call => call[0])).toEqual([other.id]);
  await f.manager.release(other.id);
  expect(f.sheets[0].protectedRanges).toHaveLength(1);
});
it("journals before sending and recovers only its own protections after an interrupted app", async () => {
  const f = fixture();
  f.repo.saveConfig({ model: "", lockSheetsDuringGeneration: true });
  await f.manager.acquire(f.p.id);
  f.sheets[0].protectedRanges.push({ protectedRangeId: 8, description: "Another user's added restriction" });
  const restarted = new GenerationSheetProtection(f.repo, { request: f.request } as any);
  await restarted.recover();
  expect(f.sheets[0].protectedRanges.map((r: any) => r.protectedRangeId)).toEqual([7, 8]);
  await restarted.acquire(f.p.id);
  expect(f.sheets[0].protectedRanges).toHaveLength(3);
  await restarted.releaseAll();
});
it("does not treat a failed or lost protection response as successful, and retains failed cleanup for retry", async () => {
  const f = fixture();
  f.repo.saveConfig({ model: "", lockSheetsDuringGeneration: true });
  f.state.lostResponse = true;
  await expect(f.manager.acquire(f.p.id)).rejects.toThrow("Could not protect");
  await expect(f.manager.acquire(f.p.id)).rejects.toThrow("Could not protect");
  f.state.failDelete = true;
  await expect(f.manager.releaseAll()).rejects.toThrow("Could not remove temporary");
  expect(f.sheets[0].protectedRanges).toHaveLength(2);
  f.state.failDelete = false;
  await f.manager.releaseAll();
  expect(f.sheets[0].protectedRanges).toHaveLength(1);
});

it("resolves profile-prefixed Links without protecting its archive or other tabs", async () => {
  const f=fixture();
  f.sheets[0].properties.title="Aaron - Links";
  f.sheets[5].properties.title="Aaron - Links - old";
  f.repo.saveConfig({model:"",lockSheetsDuringGeneration:true});
  await f.manager.acquire(f.p.id);
  const writes=f.request.mock.calls.filter(c=>c[2]==="POST");
  expect(writes[0][3].requests.map((r:any)=>r.addProtectedRange.protectedRange.range.sheetId)).toEqual([1]);
  await f.manager.releaseAll();
});
it("reuses existing Links sheet protection without changing or deleting it", async () => {
  const f=fixture();
  const existing={protectedRangeId:10,description:"User Links protection",range:{sheetId:1},warningOnly:false};
  f.sheets[0].protectedRanges.push(existing);
  f.repo.saveConfig({model:"",lockSheetsDuringGeneration:true});
  await f.manager.acquire(f.p.id);
  await f.manager.releaseAll();
  expect(f.request.mock.calls.filter(c=>c[2]==="POST")).toHaveLength(0);
  expect(f.sheets[0].protectedRanges).toContainEqual(existing);
});
it("explains existing warning-only Links protection instead of adding a conflicting sheet protection", async () => {
  const f=fixture();
  f.sheets[0].protectedRanges.push({protectedRangeId:10,range:{sheetId:1},warningOnly:true});
  f.repo.saveConfig({model:"",lockSheetsDuringGeneration:true});
  await expect(f.manager.acquire(f.p.id)).rejects.toThrow("warning-only");
  expect(f.request.mock.calls.filter(c=>c[2]==="POST")).toHaveLength(0);
});


it("releases only the requested profile workbook and leaves another workbook protected", async () => {
  const f = fixture();
  f.repo.saveConfig({ model: "", lockSheetsDuringGeneration: true });
  const second = f.repo.saveProfile({ ...f.p, id: randomUUID(), sheetId: "sheet-two" });
  const books: Record<string, any[]> = {
    "sheet-one": [{ properties: { sheetId: 1, title: "Links" }, protectedRanges: [] }],
    "sheet-two": [{ properties: { sheetId: 2, title: "Links" }, protectedRanges: [] }],
  };
  const request = async (_id: string, url: string, method = "GET", body?: any) => {
    const sheets = books[url.includes("sheet-one") ? "sheet-one" : "sheet-two"];
    if (method === "GET") return { sheets: structuredClone(sheets) };
    for (const op of body.requests) {
      if (op.addProtectedRange) sheets[0].protectedRanges.push(op.addProtectedRange.protectedRange);
      if (op.deleteProtectedRange) sheets[0].protectedRanges = sheets[0].protectedRanges.filter((r: any) => r.protectedRangeId !== op.deleteProtectedRange.protectedRangeId);
    }
    return {};
  };
  const manager = new GenerationSheetProtection(f.repo, { request } as any);
  await manager.acquire(f.p.id);
  await manager.acquire(second.id);
  await manager.release(f.p.id);
  expect(books["sheet-one"][0].protectedRanges).toHaveLength(0);
  expect(books["sheet-two"][0].protectedRanges).toHaveLength(1);
  await manager.release(second.id);
  expect(books["sheet-two"][0].protectedRanges).toHaveLength(0);
});
