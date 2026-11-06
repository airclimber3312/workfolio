import { expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { registerCareerLocalReads } from "../../electron/features/career/localReadService";
import { privateSchema, profileSchema } from "../../shared/career";

it("reads committed preferences and private details during an active writer, without migrations or write access", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-local-read-"));
  const writer = new WorkspaceDatabase(root);
  let reader: WorkspaceDatabase | undefined;
  const cipher = { seal: (value: string) => value, open: (value: string) => value };
  try {
    const repo = new CareerRepository(writer, cipher);
    const profile = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Candidate", createdAt: 1, updatedAt: 1 }), privateSchema.parse({ emailPassword: "saved-value" }));
    const save = (key: string, value: unknown) => writer.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(key, JSON.stringify(value));
    save("jobs:preferences:batch", { aggressive: true });
    save("jobs:preferences:profile:" + profile.id, { onlyFailed: true });
    save("url-cleaner:rules", { parameters: ["utm_*"], removeTrailingSlash: false });
    // Hold the writer before opening the reader: startup must not run migrations.
    writer.connection.exec("BEGIN IMMEDIATE");
    try {
      save("jobs:preferences:batch", { aggressive: false });
      reader = new WorkspaceDatabase(root, { readOnly: true });
      const handlers = new Map<string, (...args: any[]) => any>();
      registerCareerLocalReads((name, handler) => handlers.set(name, handler), new CareerRepository(reader, cipher));
      expect(handlers.get("career:jobs:preferences")!()).toMatchObject({ aggressive: true });
      expect(handlers.get("career:jobs:preferences")!(profile.id)).toMatchObject({ onlyFailed: true });
      expect(handlers.get("career:private")!(profile.id)).toMatchObject({ emailPassword: "saved-value" });
      expect(handlers.get("career:urls:rules")!()).toEqual({ parameters: ["utm_*"], removeTrailingSlash: false });
      expect(() => handlers.get("career:private")!(randomUUID())).toThrow();
      expect(() => handlers.get("career:jobs:preferences")!("invalid")).toThrow();
      expect(() => reader!.connection.prepare("DELETE FROM career_settings").run()).toThrow(/readonly|read-only/i);
      writer.connection.exec("COMMIT");
      expect(handlers.get("career:jobs:preferences")!()).toMatchObject({ aggressive: false });
    } finally {
      if (writer.connection.isTransaction) writer.connection.exec("ROLLBACK");
    }
  } finally { reader?.close(); writer.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
