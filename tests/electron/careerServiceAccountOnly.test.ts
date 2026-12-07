import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
  dialog: {},
  clipboard: {},
  shell: {},
  BrowserWindow: class {},
}));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import {
  CareerRepository,
  osCipher,
} from "../../electron/features/career/repository";
import { NativeCareerSheets } from "../../electron/features/career/nativeSheets";
import { profileGenerationSettingsSchema, profileSchema } from "../../shared/career";
import { defaultProfileFields } from "../../shared/careerProfileFields";
import { randomUUID } from "node:crypto";
import { registerCareer } from "../../electron/features/career/register";
it("saves AI generation settings locally without fetching or writing profile Info", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-generation-settings-"));
  const db = new WorkspaceDatabase(root), repo = new CareerRepository(db);
  const handlers = new Map<string, Function>();
  const readInfo = vi.spyOn(NativeCareerSheets.prototype, "readInfo");
  const writeInfo = vi.spyOn(NativeCareerSheets.prototype, "writeInfo");
  const syncInfo = vi.spyOn(NativeCareerSheets.prototype, "syncConfiguredInfo");
  try {
    const profile = repo.saveProfile(profileSchema.parse({
      id: randomUUID(), name: "Example", email: "contact@example.com",
      sheetId: "linked-sheet", fieldDefinitions: defaultProfileFields,
      status: "Active", createdAt: 1, updatedAt: 1,
    }));
    const template = repo.saveTemplate({
      id: randomUUID(), profileId: profile.id, name: "Example resume",
      kind: "resume", html: "<p>{{data.summary}}</p>",
    });
    registerCareer((key, fn) => handlers.set(key, fn), db, () => null as any);
    const save = handlers.get("career:profile:generation-settings")!;
    const settings = profileGenerationSettingsSchema.parse({
      tailoringPrompt: "Write a concise resume.", tailoringPromptName: "resume.txt",
      salaryPrompt: "Use the posted salary.", salaryCurrencies: [],
      defaultResumeTemplate: template.id,
    });
    expect(save(profile.id, settings)).toMatchObject(settings);
    expect(repo.profile(profile.id)).toMatchObject({
      ...settings, email: profile.email, sheetId: profile.sheetId,
      fieldDefinitions: profile.fieldDefinitions,
    });
    expect(() => save(profile.id, { ...settings, sheetId: "other" })).toThrow();
    repo.saveProfile({ ...repo.profile(profile.id), status: "Paused" });
    expect(() => save(profile.id, settings)).toThrow("read-only");
    expect(readInfo).not.toHaveBeenCalled();
    expect(writeInfo).not.toHaveBeenCalled();
    expect(syncInfo).not.toHaveBeenCalled();
  } finally {
    readInfo.mockRestore();
    writeInfo.mockRestore();
    syncInfo.mockRestore();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("saves generation protection per profile and retains its legacy default when editing AI settings", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "profile-protection-"));
  const db = new WorkspaceDatabase(root), repo = new CareerRepository(db);
  const handlers = new Map<string, Function>();
  try {
    const profiles = ["First", "Second", "Third"].map(name =>
      repo.saveProfile(profileSchema.parse({ id: randomUUID(), name, createdAt: 1, updatedAt: 1 })),
    );
    registerCareer((key, fn) => handlers.set(key, fn), db, () => null as any);
    const save = handlers.get("career:generation-lock:save")!;
    await save(true);
    await save(false, [profiles[0].id]);
    expect(profiles.map(profile => repo.generationProtectionEnabled(profile.id))).toEqual([false, true, true]);
    await save(false, [profiles[1].id, profiles[2].id]);
    await save(true, [profiles[0].id, profiles[2].id]);
    await expect(save(false, [profiles[0].id, randomUUID()])).rejects.toThrow();
    handlers.get("career:config")!({ model: "test", generationConcurrency: 12 });
    const reloaded = new CareerRepository(db);
    expect(profiles.map(profile => reloaded.generationProtectionEnabled(profile.id))).toEqual([true, false, true]);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("removes legacy Google-user configuration and credentials on startup while preserving service-account and AI keys", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "service-account-only-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db),
    handlers = new Map<string, Function>();
  const seal = vi
    .spyOn(osCipher, "seal")
    .mockImplementation((s) => Buffer.from(s).toString("base64"));
  const open = vi
    .spyOn(osCipher, "open")
    .mockImplementation((s) => Buffer.from(s, "base64").toString());
  try {
    db.connection
      .prepare("INSERT INTO career_settings(key,data) VALUES('config',?)")
      .run(
        JSON.stringify({
          model: "fixture-model",
          googleClientId: "legacy.apps.googleusercontent.com",
        }),
      );
    repo.setSecret("google-client-secret", "legacy-client-secret");
    repo.setSecret("google:legacy-profile", "legacy-session");
    repo.setSecret(
      "google-service-account",
      JSON.stringify({
        client_email: "fixture@project.iam.gserviceaccount.com",
      }),
    );
    repo.setSecret("poe", "retained-poe-key");
    const legacyProfile = repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Example",
        createdAt: 1,
        updatedAt: 1,
        applyStatusOptions: ["Applied", "Saved", "Interview", "Custom status"],
      }),
    );
    registerCareer(
      (key, handler) => handlers.set(key, handler),
      db,
      () => null as any,
    );
    expect(repo.hasSecret("google-client-secret")).toBe(false);
    expect(repo.profile(legacyProfile.id).applyStatusOptions).toEqual([
      "Applied",
      "Custom status",
    ]);
    expect(
      handlers.get("career:snapshot")!().config.choices.applyStatuses,
    ).not.toContain("Interview");

    expect(repo.hasSecret("google:legacy-profile")).toBe(false);
    expect(repo.secret("poe")).toBe("retained-poe-key");
    expect(repo.hasSecret("google-service-account")).toBe(true);
    const custom = {
      resumeTypes: ["Python", "Rust"],
      applyStatuses: ["Applied", "Callback"],
    };
    handlers.get("career:choices:save")!(custom);
    expect(handlers.get("career:snapshot")!().config.choices).toEqual(custom);

    expect(
      JSON.parse(
        String(
          db.connection
            .prepare("SELECT data FROM career_settings WHERE key='config'")
            .get()!.data,
        ),
      ),
    ).toEqual({ model: "fixture-model", generationConcurrency: 30, profileConcurrency: 10, lockSheetsDuringGeneration: false });
    expect(handlers.get("career:snapshot")!().config).toMatchObject({
      model: "fixture-model",
      poeConfigured: true,
      serviceAccountEmail: "fixture@project.iam.gserviceaccount.com",
    });
    expect(handlers.get("career:config")!({ model: "new-model" }).model).toBe(
      "new-model",
    );
    expect(repo.secret("poe")).toBe("retained-poe-key");
    expect(
      handlers.get("career:config")!({
        model: "new-model",
        generationConcurrency: 60,
      }).generationConcurrency,
    ).toBe(60);
    expect(
      handlers.get("career:config")!({ model: "updated-model" })
        .generationConcurrency,
    ).toBe(60);
    expect(new CareerRepository(db).config().generationConcurrency).toBe(60);
    for (const generationConcurrency of [0, -1, 1.5, "30", Number.MAX_SAFE_INTEGER + 1])
      expect(() =>
        handlers.get("career:config")!({
          model: "new-model",
          generationConcurrency,
        }),
      ).toThrow();
    const read = handlers.get("career:jobs:preferences")!;
    const save = handlers.get("career:jobs:preferences:save")!;
    expect(read()).toEqual({
      fillDocumentContents: false,
      evaluateAts: false,
      aggressive: false,
      removeNotValid: true,
      onlyMissingOrFailed: false,
      onlyFailed: false,
      searchAcrossDates: false,
    });
    save(undefined, {
      fillDocumentContents: true,
      aggressive: true,
      removeNotValid: false,
      onlyMissingOrFailed: true,
      onlyFailed: true,
      searchAcrossDates: true,
    });
    save(legacyProfile.id, { aggressive: false, removeNotValid: true });
    expect(read().aggressive).toBe(true);
    expect(read(legacyProfile.id).aggressive).toBe(false);
    save(undefined, { onlyFailed: false });
    expect(read()).toMatchObject({
      fillDocumentContents: true,
      aggressive: true,
      removeNotValid: false,
      onlyMissingOrFailed: true,
      onlyFailed: false,
      searchAcrossDates: true,
    });
    expect(handlers.get("career:snapshot")!().config.workspace).toEqual({
      activityExpanded: false,
    });
    const saveWorkspace = handlers.get("career:workspace:preferences:save")!;
    saveWorkspace({
      selectedProfiles: [legacyProfile.id, legacyProfile.id],
      activityExpanded: true,
    });
    expect(handlers.get("career:snapshot")!().config.workspace).toEqual({
      selectedProfiles: [legacyProfile.id],
      activityExpanded: true,
    });
    saveWorkspace({ selectedProfiles: [] });
    expect(handlers.get("career:snapshot")!().config.workspace).toEqual({
      selectedProfiles: [],
      activityExpanded: true,
    });
    const reloaded = new Map<string, Function>();
    registerCareer(
      (key, fn) => reloaded.set(key, fn),
      db,
      () => null as any,
    );
    expect(reloaded.get("career:snapshot")!().config.workspace).toEqual({
      selectedProfiles: [],
      activityExpanded: true,
    });
    expect(() => saveWorkspace({ activityExpanded: "yes" })).toThrow();
    expect(reloaded.get("career:jobs:preferences")!()).toEqual(read());
    expect(reloaded.get("career:jobs:preferences")!(legacyProfile.id)).toEqual(
      read(legacyProfile.id),
    );
    expect(() => save(undefined, { aggressive: "yes" })).toThrow();
    expect(() => save(undefined, { selectedJobIds: [] })).toThrow();
  } finally {
    seal.mockRestore();
    open.mockRestore();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("coalesces duplicate reads while allowing cached Blacklist reads independently of Info", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-editor-queue-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db),
    handlers = new Map<string, Function>(),
    events: string[] = [];
  let release: () => void = () => {};
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const info = vi
    .spyOn(NativeCareerSheets.prototype, "readInfo")
    .mockImplementation(async () => {
      events.push("info start");
      await barrier;
      events.push("info end");
      return [["Name:", "Example"]];
    });
  const blacklist = vi
    .spyOn(NativeCareerSheets.prototype, "readBlacklist")
    .mockImplementation(async () => {
      events.push("blacklist");
      return [["Company"]];
    });
  try {
    const p = repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Example",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    registerCareer(
      (key, handler) => handlers.set(key, handler),
      db,
      () => null as any,
    );
    const one = handlers.get("career:info:read")!(p.id),
      duplicate = handlers.get("career:info:read")!(p.id),
      two = handlers.get("career:blacklist:read")!(p.id);
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toContain("info start");
    expect(events).toContain("blacklist");
    release();
    await expect(Promise.all([one, duplicate, two])).resolves.toEqual([
      [["Name:", "Example"]],
      [["Name:", "Example"]],
      [["Company"]],
    ]);
    expect(info).toHaveBeenCalledTimes(1);
    expect(blacklist).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["blacklist", "info start", "info end"]);
  } finally {
    release();
    info.mockRestore();
    blacklist.mockRestore();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("initializes common lists on profile creation/reconnection, offers scoped resync, and retries failed setup", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-shared-setup-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db),
    handlers = new Map<string, Function>();
  const events: string[] = [];
  const common = vi
    .spyOn(NativeCareerSheets.prototype, "writeCommon")
    .mockImplementation(async (id) => {
      events.push("common:" + id);
    });
  const date = vi
    .spyOn(NativeCareerSheets.prototype, "syncDate")
    .mockImplementation(async (id) => {
      events.push("date:" + id);
      return 0;
    });
  const info = vi
    .spyOn(NativeCareerSheets.prototype, "readInfo")
    .mockResolvedValue([["Ethnicity:", "East Asian"], ["Work Authorization", "US Citizen"], ["County", ""], ["Country", "US"], ["Sex", "Male"], ["Transgender", "No"], ["Sexual orientation", "Heterosexual / Straight"], ["Veteran status", "Not a veteran"], ["Disability", "No"]]);
  const refreshInfo = vi
    .spyOn(NativeCareerSheets.prototype, "refreshTab")
    .mockResolvedValue(0);
  try {
    repo.setGlobalBlacklist(["Shared company"]);
    repo.setCommonTemporaryBlacklist(["Shared temporary"]);
    registerCareer(
      (key, fn) => handlers.set(key, fn),
      db,
      () => null as any,
    );
    const p = profileSchema.parse({
      id: randomUUID(),
      name: "New",
      sheetId: "sheet-one",
      createdAt: 1,
      updatedAt: 1,
    });
    const saved = await handlers.get("career:profile:save")!(p);
    expect(common).toHaveBeenCalledWith(
      p.id,
      ["Shared company"],
      ["Shared temporary"],
    );
    expect(events).toEqual(["common:" + p.id, "date:" + p.id]);
    expect(saved.globalBlacklist).toEqual(["Shared company"]);
    common.mockClear();
    date.mockClear();
    await handlers.get("career:profile:save")!({ ...saved, outputFolder: "" });
    expect(common).not.toHaveBeenCalled();
    expect(date).not.toHaveBeenCalled();
    repo.setGlobalBlacklist(["Updated shared"]);
    await handlers.get("career:shared-lists:sync")!(p.id);
    expect(common).toHaveBeenCalledWith(
      p.id,
      ["Updated shared"],
      ["Shared temporary"],
    );
    expect(date).not.toHaveBeenCalled();
    common.mockClear();
    await handlers.get("career:profile:save")!({
      ...repo.profile(p.id),
      sheetId: "sheet-two",
    });
    expect(common).toHaveBeenCalledTimes(1);
    expect(date).toHaveBeenCalledTimes(1);
    const q = profileSchema.parse({
      id: randomUUID(),
      name: "Retry",
      sheetId: "sheet-retry",
      createdAt: 1,
      updatedAt: 1,
    });
    common.mockRejectedValueOnce(new Error("HTTP 503"));
    await expect(handlers.get("career:profile:save")!(q)).rejects.toThrow(
      "HTTP 503",
    );
    expect(repo.profile(q.id).syncError).toContain("HTTP 503");
    common.mockClear();
    date.mockClear();
    await handlers.get("career:profile:save")!(repo.profile(q.id));
    expect(common).toHaveBeenCalledTimes(1);
    expect(date).toHaveBeenCalledTimes(1);
    expect(repo.profile(q.id).syncError).toBe("");
    expect(repo.globalBlacklist()).toEqual(["Updated shared"]);
  } finally {
    refreshInfo.mockRestore();
    info.mockRestore();
    common.mockRestore();
    date.mockRestore();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it.each([false, true])("reconciles unchanged default Info fields without rewriting matching values (configured: %s)", async configured => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-ethnicity-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db),
    handlers = new Map<string, Function>();
  let rows = [
    ["Name:", "Name in Sheet"],
    ["Ethnicity:", ""],
    ["Citizenship:", "Ctizen"],
  ];
  const read = vi
    .spyOn(NativeCareerSheets.prototype, "readInfo")
    .mockImplementation(async () => rows.map((row) => [...row]));
  const write = vi
    .spyOn(NativeCareerSheets.prototype, "writeInfo")
    .mockImplementation(async (_id, value) => {
      rows = value.map((row) => [...row]);
    });
  try {
    const p = repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Example",
        sheetId: "sheet",
        fieldDefinitions: configured ? defaultProfileFields : undefined,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    registerCareer(
      (key, fn) => handlers.set(key, fn),
      db,
      () => null as any,
    );
    await handlers.get("career:profile:save")!(p);
    expect(read).toHaveBeenCalledWith(p.id, true);
    expect(rows).toEqual([
      ["Name:", "Name in Sheet"],
      ["Ethnicity:", "East Asian"],
      ["Work Authorization", "US Citizen"],
      ["County", ""],
      ["Country", "US"],
      ["Sex", "Male"],
      ["Transgender", "No"],
      ["Sexual orientation", "Heterosexual / Straight"],
      ["Veteran status", "Not a veteran"],
      ["Disability", "No"],
    ]);
    expect(write).toHaveBeenCalledTimes(1);
    await handlers.get("career:profile:save")!(repo.profile(p.id));
    expect(write).toHaveBeenCalledTimes(1);
    rows[1][1] = "Hispanic or Latino";
    await handlers.get("career:profile:save")!(repo.profile(p.id));
    expect(rows[1][1]).toBe("East Asian");
    expect(write).toHaveBeenCalledTimes(2);
    rows[2][1] = "";
    await handlers.get("career:profile:save")!(repo.profile(p.id));
    expect(rows[2][1]).toBe("US Citizen");
    expect(write).toHaveBeenCalledTimes(3);
  } finally {
    read.mockRestore();
    write.mockRestore();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});


it("imports a dropped HTML template through the same validation and sanitization", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dropped-template-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db);
  const handlers = new Map<string, Function>();
  try {
    const profile = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Candidate", createdAt: 1, updatedAt: 1 }));
    registerCareer((key, fn) => handlers.set(key, fn), db, () => null as any);
    const load = handlers.get("career:html")!;
    const imported = await load(profile.id, "cover", {
      name: "cover.htm",
      html: "<p>{{coverLetterBody}}</p><script>alert(1)</script>",
    });
    expect(imported).toMatchObject({ profileId: profile.id, name: "cover.htm", kind: "cover" });
    expect(imported.html).toContain("{{data.coverLetterBody}}");
    expect(imported.html).not.toContain("<script");
    await expect(load(profile.id, "resume", { name: "resume.txt", html: "<p>{{summary}}</p>" }))
      .rejects.toThrow("Choose an HTML template.");
    await expect(load(profile.id, "resume", { name: "resume.html", html: "<p>Missing fields</p>" }))
      .rejects.toThrow("Template needs at least one");
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it.each(["Paused","Retired","Archived"] as const)("blocks mutations for %s profiles while header status changes and reads remain available", async status => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"profile-read-only-")),db=new WorkspaceDatabase(root),repo=new CareerRepository(db),handlers=new Map<string,Function>();
  const sync=vi.spyOn(NativeCareerSheets.prototype,"writeCommon").mockResolvedValue();
  const info=vi.spyOn(NativeCareerSheets.prototype,"readInfo").mockResolvedValue([["Name","Readonly"]]);
  try {
    const p=repo.saveProfile(profileSchema.parse({id:randomUUID(),name:"Readonly",status,sheetId:"sheet",createdAt:1,updatedAt:1}));
    registerCareer((key,fn)=>handlers.set(key,fn),db,()=>null as any);
    for(const [channel,args] of [
      ["career:profile:save",[{...p,status:"Active",name:"Changed"}]],
      ["career:info:write",[p.id,[],[]]], ["career:blacklist:write",[p.id,[],[]]],
      ["career:shared-lists:sync",[p.id]], ["career:batch:start",["workflow",[p.id]]],
      ["career:batch:import",[[p.id],"https://example.com"]],
      ["career:sheet:removeRed",[[p.id]]], ["career:generated:clear",[[p.id],[randomUUID()],"all"]],
      ["career:profile-documents:import",[p.id]], ["career:html",[p.id,"resume"]],
    ] as [string,any[]][]) {
      await expect(Promise.resolve().then(()=>handlers.get(channel)!(...args))).rejects.toThrow("read-only");
    }
    expect(repo.profile(p.id).name).toBe("Readonly");
    expect(sync).not.toHaveBeenCalled();
    expect(await handlers.get("career:info:read")!(p.id)).toEqual([["Name","Readonly"]]);
    const results=await handlers.get("career:blacklist:common")!([p.id],["Company"]);
    expect(results[0].message).toContain("skipped");
    expect(sync).not.toHaveBeenCalled();
    expect(repo.globalBlacklist()).toEqual(["Company"]);
    const active=await handlers.get("career:profile:status")!(p.id,"Active");
    expect(active.status).toBe("Active");
    expect(repo.profile(p.id).status).toBe("Active");
    expect(repo.profile(p.id).name).toBe("Readonly");
  } finally {sync.mockRestore();info.mockRestore();db.close();fs.rmSync(root,{recursive:true,force:true});}
});
