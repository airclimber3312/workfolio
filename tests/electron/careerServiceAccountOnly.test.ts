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
import { profileSchema } from "../../shared/career";
import { randomUUID } from "node:crypto";
import { registerCareer } from "../../electron/features/career/register";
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
    ).toEqual({ model: "fixture-model", generationConcurrency: 30 });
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
        generationConcurrency: 10,
      }).generationConcurrency,
    ).toBe(10);
    expect(
      handlers.get("career:config")!({ model: "updated-model" })
        .generationConcurrency,
    ).toBe(10);
    expect(new CareerRepository(db).config().generationConcurrency).toBe(10);
    for (const generationConcurrency of [0, 51, 1.5, "30"])
      expect(() =>
        handlers.get("career:config")!({
          model: "new-model",
          generationConcurrency,
        }),
      ).toThrow();
    const read = handlers.get("career:jobs:preferences")!;
    const save = handlers.get("career:jobs:preferences:save")!;
    expect(read()).toEqual({
      aggressive: false,
      removeNotValid: true,
      onlyMissingOrFailed: false,
      onlyFailed: false,
      searchAcrossDates: false,
    });
    save(undefined, {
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
      aggressive: true,
      removeNotValid: false,
      onlyMissingOrFailed: true,
      onlyFailed: false,
      searchAcrossDates: true,
    });
    const reloaded = new Map<string, Function>();
    registerCareer(
      (key, fn) => reloaded.set(key, fn),
      db,
      () => null as any,
    );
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
