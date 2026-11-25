import {serviceAccountKey} from "./serviceAccountKey";
import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import type { CareerRepository } from "./repository";
import type { CareerGoogle } from "./google";
import { resolveWorkbookTabs } from "./sheetTabs";

const journalSchema = z.array(
  z.object({
    profileId: z.string().uuid(),
    sheetId: z.string().min(1),
    ids: z.array(z.number().int()),
  }),
);
type Entry = z.infer<typeof journalSchema>[number];

/** Adds only app-owned protections; never changes sharing or existing protections. */
export class GenerationSheetProtection {
  private queue: Promise<unknown> = Promise.resolve();
  private recovered = false;
  private activeSheets = new Set<string>();
  private failures = new Map<string, string>();
  private entries: Entry[];
  private owner: string;
  constructor(
    private repo: CareerRepository,
    private google: CareerGoogle,
  ) {
    const read = (key: string) =>
      repo.db.connection
        .prepare("SELECT data FROM career_settings WHERE key=?")
        .get(key)?.data;
    const owner = read("generation-protection-owner");
    this.owner = typeof owner === "string" ? owner : randomUUID();
    if (!owner) this.put("generation-protection-owner", this.owner);
    const saved = read("generation-protections");
    this.entries = saved ? journalSchema.parse(JSON.parse(String(saved))) : [];
  }
  private put(key: string, value: string) {
    this.repo.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(key, value);
  }
  private persist() {
    this.put("generation-protections", JSON.stringify(this.entries));
  }
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => {});
    return result;
  }
  private prefix() {
    return "Workfolio generation lock " + this.owner + ":";
  }
  private url(sheetId: string) {
    return (
      "https://sheets.googleapis.com/v4/spreadsheets/" +
      encodeURIComponent(sheetId)
    );
  }
  private async metadata(entry: Entry) {
    return this.google.request(
      entry.profileId,
      this.url(entry.sheetId) +
        "?fields=sheets(properties(sheetId,title),protectedRanges(protectedRangeId,description,range,warningOnly))",
    );
  }
  private async releaseEntries(sheetId?: string) {
    const failures: string[] = [];
    for (const entry of [...this.entries]) {
      if (sheetId && entry.sheetId !== sheetId) continue;
      try {
        const profile =
          this.repo.profiles().find((p) => p.id === entry.profileId) ||
          this.repo.profiles()[0];
        if (!profile)
          throw new Error(
            "Add a profile with service-account access to recover its temporary protection.",
          );
        entry.profileId = profile.id;
        const metadata = await this.metadata(entry);
        const ids: number[] = (metadata.sheets || []).flatMap((sheet: any) =>
          (sheet.protectedRanges || [])
            .filter(
              (range: any) =>
                entry.ids.includes(range.protectedRangeId) &&
                String(range.description || "").startsWith(this.prefix()),
            )
            .map((range: any) => range.protectedRangeId),
        );
        if (ids.length)
          await this.google.request(
            entry.profileId,
            this.url(entry.sheetId) + ":batchUpdate",
            "POST",
            {
              requests: ids.map((id) => ({
                deleteProtectedRange: { protectedRangeId: id },
              })),
            },
          );
        this.activeSheets.delete(entry.sheetId);
        this.failures.delete(entry.sheetId);
        this.entries = this.entries.filter((item) => item !== entry);
        this.persist();
      } catch (error) {
        failures.push((error as Error).message);
      }
    }
    if (failures.length)
      throw new Error(
        "Could not remove temporary Google Sheet protection: " +
          failures.join("; "),
      );
  }
  recover() {
    return this.exclusive(async () => {
      if (this.recovered) return;
      try { await this.releaseEntries(); } finally { this.recovered = true; }
    });
  }
  async acquire(profileId: string, force = false) {
    await this.recover().catch(() => {});
    return this.exclusive(async () => {
      if (!force && !this.repo.generationProtectionEnabled(profileId)) return;
      const profile = this.repo.profile(profileId);
      if (!profile.sheetId)
        throw new Error(
          "Link this profile's Google Sheet before enabling protection.",
        );
      if (this.activeSheets.has(profile.sheetId)) return;
      if (this.entries.some((entry) => entry.sheetId === profile.sheetId))
        throw new Error(
          this.failures.get(profile.sheetId) ||
            "A previous protection attempt needs cleanup. Uncheck Protect Google Sheets during generation and retry.",
        );
      const credentials = JSON.parse(
        this.repo.secret(serviceAccountKey(profile.googleServiceAccount)) || "{}",
      );
      const email = z.string().email().parse(credentials.client_email);
      const entry: Entry = { profileId, sheetId: profile.sheetId, ids: [] };
      const metadata = await this.metadata(entry);
      const occupied = new Set<number>(
        (metadata.sheets || []).flatMap((sheet: any) =>
          (sheet.protectedRanges || []).map(
            (range: any) => range.protectedRangeId,
          ),
        ),
      );
      const linksTitle = resolveWorkbookTabs(metadata).Links;
      const sheets = (metadata.sheets || []).filter(
        (sheet: any) => sheet.properties?.title === linksTitle,
      );
      if (!sheets.length)
        throw new Error("No Links sheet is available to protect.");
      const existing = (sheets[0].protectedRanges || []).find((range: any) =>
        range.range?.sheetId === sheets[0].properties.sheetId &&
        !range.range.startRowIndex && !range.range.startColumnIndex &&
        range.range.endRowIndex === undefined && range.range.endColumnIndex === undefined,
      );
      if (existing) {
        if (existing.warningOnly)
          throw new Error("Links already has warning-only sheet protection. Change it to restrict editing in Google Sheets before enabling generation protection.");
        // Sheets permits only one whole-sheet protection. Keep the user's
        // existing protection and permissions; never replace or remove it.
        this.entries.push(entry);
        this.persist();
        this.activeSheets.add(profile.sheetId);
        return;
      }
      const requests = sheets.map((sheet: any) => {
        let id = randomInt(1, 2_000_000_000);
        while (occupied.has(id)) id = randomInt(1, 2_000_000_000);
        occupied.add(id);
        entry.ids.push(id);
        return {
          addProtectedRange: {
            protectedRange: {
              protectedRangeId: id,
              range: { sheetId: sheet.properties.sheetId },
              description: this.prefix() + profile.sheetId,
              warningOnly: false,
              editors: {
                users: [email],
                groups: [],
                domainUsersCanEdit: false,
              },
            },
          },
        };
      });
      // Journal before sending: a lost HTTP response must not leave an untracked lock.
      this.entries.push(entry);
      this.persist();
      try {
        await this.google.request(
          profileId,
          this.url(profile.sheetId) + ":batchUpdate",
          "POST",
          { requests },
        );
        this.activeSheets.add(profile.sheetId);
      } catch (error) {
        // Only this workbook has just been attempted; retain the journal for retry/recovery.
        const message =
          "Could not protect Google Sheet before generation: " +
          (error as Error).message;
        this.failures.set(profile.sheetId, message);
        throw new Error(message);
      }
    });
  }
  release(profileId: string) {
    const sheetId = this.repo.profile(profileId).sheetId;
    if (!sheetId) return Promise.resolve();
    return this.exclusive(() => this.releaseEntries(sheetId));
  }
  releaseAll() {
    return this.exclusive(() => this.releaseEntries());
  }
}
