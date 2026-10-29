import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { profileSchema } from "../../shared/career";
import {
  normalizeProfileTimezone,
  profileTimezoneForSheet,
  commonProfileTimezones,
} from "../../shared/careerTimezones";
import { profileToday } from "../../shared/careerWorkbook";
import { profileTemplateValues } from "../../shared/careerTemplateData";

it("normalizes Armon's legacy sheet timezone before profile/date/template rendering", () => {
  const p = profileSchema.parse({
    id: randomUUID(),
    name: "Armon Safai",
    timezone: "Pacific Timezone",
    createdAt: 1,
    updatedAt: 1,
  });
  expect(p.timezone).toBe("America/Los_Angeles");
  expect(profileTimezoneForSheet("Pacific Timezone")).toBe("PT");
  expect(profileToday(p)).toBe(
    profileToday({ timezone: "America/Los_Angeles" }),
  );
  // Raw old records and sheet values can reach consumers before schema migration.
  expect(profileToday({ timezone: "Pacific Timezone" })).toBe(profileToday(p));
  expect(profileTemplateValues({ timezone: "Pacific Timezone" }).today).toBe(
    profileTemplateValues(p).today,
  );
});

it("accepts common descriptive and selector labels while retaining regional zones", () => {
  for (const value of [
    "Pacific",
    "Pacific Time",
    " pacific   timezone ",
    "Pacific Time Zone",
    "Pacific Standard Time",
    "Pacific Daylight Time",
    "PT - Pacific Time",
    "PST",
    "PDT",
  ])
    expect(normalizeProfileTimezone(value)).toBe("America/Los_Angeles");
  expect(normalizeProfileTimezone("Central Timezone")).toBe("America/Chicago");
  expect(normalizeProfileTimezone("Eastern Time")).toBe("America/New_York");
  expect(normalizeProfileTimezone("Europe/Paris")).toBe("Europe/Paris");
  for (const [zone, label] of commonProfileTimezones) {
    expect(normalizeProfileTimezone(zone)).toBe(zone);
    expect(normalizeProfileTimezone(label)).toBe(zone);
  }
});

it("keeps unknown or malformed legacy values from crashing date consumers", () => {
  for (const timezone of [
    "Not a real zone",
    "../../invalid",
    "",
    "Unknown Timezone",
  ]) {
    expect(normalizeProfileTimezone(timezone)).toBe("UTC");
    expect(profileToday({ timezone })).toBe(profileToday({ timezone: "UTC" }));
    expect(() => profileTemplateValues({ timezone })).not.toThrow();
  }
});

it("shows a data warning while retaining the rest of the profile and original stored value", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workfolio-timezone-"));
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db);
  try {
    const profile = repo.saveProfile(
      profileSchema.parse({
        id: randomUUID(),
        name: "Armon Safai",
        email: "test@example.com",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    db.connection
      .prepare(
        "UPDATE career_profiles SET data=json_set(data,'$.timezone',?) WHERE id=?",
      )
      .run("Pacific Timezone", profile.id);
    const loaded = repo.profile(profile.id);
    expect(loaded.timezone).toBe("America/Los_Angeles");
    expect(loaded.email).toBe("test@example.com");
    expect(repo.profileDataWarnings(profile.id).join(" ")).toContain(
      '"Pacific Timezone" was interpreted as America/Los_Angeles',
    );
    expect(
      JSON.parse(
        String(
          db.connection
            .prepare("SELECT data FROM career_profiles WHERE id=?")
            .get(profile.id)!.data,
        ),
      ).timezone,
    ).toBe("Pacific Timezone");
    repo.saveProfile(loaded);
    expect(repo.profileDataWarnings(profile.id)).toEqual([]);
  } finally {
    db.connection.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
