import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({
  safeStorage: {},
  dialog: {},
  clipboard: {},
  shell: {},
}));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { importSheetTables } from "../../electron/features/career/sheetData";
import { profileSchema } from "../../shared/career";

it("never waits for OS encryption while a sheet import holds SQLite's writer lock", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-thread-lock-")),
    db = new WorkspaceDatabase(root);
  const seal = vi.fn((value: string) => {
    expect(db.connection.isTransaction).toBe(false);
    return value;
  });
  const open = vi.fn((value: string) => {
    expect(db.connection.isTransaction).toBe(false);
    return value;
  });
  const repo = new CareerRepository(db, { seal, open });
  try {
    const p = repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Test",
        createdAt: 1,
        updatedAt: 1,
      }),
      { ssn: "123450059", dob: "1990-09-11" } as any,
    );
    importSheetTables(
      repo,
      p,
      [],
      [["Company"], ["Global blacklist"], ["Shared", "", "Specific"]],
      [
        ["DOB", "1990-09-12"],
        ["SSN", "0059"],
      ],
    );
    expect(repo.privateProfile(p.id)).toMatchObject({
      ssn: "123450059",
      dob: "1990-09-12",
    });
    const commit = repo.prepareSecretSave("poe", "test-secret");
    db.transaction(commit);
    expect(repo.secret("poe")).toBe("test-secret");
    expect(seal).toHaveBeenCalledTimes(3);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
