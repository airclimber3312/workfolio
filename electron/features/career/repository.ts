import { isMainThread } from "node:worker_threads";
import { uniqueCompanies } from "../../../shared/careerCompanies";
import { hostCipher } from "./workerHost";
import { normalizeTemplate } from "./templateImport";
import { salaryPromptForEditing } from "../../../shared/careerSalaryPrompt";
import { normalizeProfileTimezone } from "../../../shared/careerTimezones";
import { randomInt } from "node:crypto";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import {
  profileSchema,
  careerGenerationConcurrencySchema,
  defaultCareerProfileConcurrency,
  privateSchema,
  applicationSchema,
  documentSchema,
  templateSchema,
  type CareerProfile,
  type PrivateProfile,
  type CareerApplication,
  type CareerDocument,
  type AtsAssessment,
  type CareerTemplate,
} from "../../../shared/career";

export interface Cipher {
  seal(value: string): string;
  open(value: string): string;
}
export const osCipher: Cipher = {
  seal(value) {
    if (!isMainThread) return hostCipher("seal", value);
    const { safeStorage } = require("electron") as typeof import("electron");
    if (
      !safeStorage.isEncryptionAvailable() ||
      (process.platform === "linux" &&
        safeStorage.getSelectedStorageBackend() === "basic_text")
    )
      throw new Error(
        "OS-backed secure storage is required for identity details and credentials.",
      );
    return safeStorage.encryptString(value).toString("base64");
  },
  open(value) {
    if (!isMainThread) return hostCipher("open", value);
    const { safeStorage } = require("electron") as typeof import("electron");
    if (!safeStorage.isEncryptionAvailable())
      throw new Error("OS secure storage is unavailable.");
    try {
      return safeStorage.decryptString(Buffer.from(value, "base64"));
    } catch {
      throw new Error(
        "These private details cannot be unlocked on this OS account. Re-enter them on this computer.",
      );
    }
  },
};
export class CareerRepository {
  constructor(
    readonly db: WorkspaceDatabase,
    readonly cipher: Cipher = osCipher,
  ) {}
  deletedApplicationUrls(profileId: string): string[] {
    const row = this.db.connection
      .prepare("SELECT data FROM career_settings WHERE key=?")
      .get("deleted-jobs:" + profileId);
    return row ? JSON.parse(String(row.data)) : [];
  }
  private setDeletedApplicationUrls(profileId: string, urls: string[]) {
    this.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run("deleted-jobs:" + profileId, JSON.stringify([...new Set(urls)]));
  }
  globalBlacklist(): string[] {
    const row = this.db.connection
      .prepare("SELECT data FROM career_settings WHERE key='global_blacklist'")
      .get();
    return row ? JSON.parse(String(row.data)) : [];
  }
  setGlobalBlacklist(values: string[]) {
    this.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('global_blacklist',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(uniqueCompanies(values)));
  }
  commonTemporaryBlacklist(): string[] | undefined {
    const row = this.db.connection
      .prepare(
        "SELECT data FROM career_settings WHERE key='common_temporary_blacklist'",
      )
      .get();
    return row ? JSON.parse(String(row.data)) : undefined;
  }
  setCommonTemporaryBlacklist(values: string[]) {
    this.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('common_temporary_blacklist',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(uniqueCompanies(values)));
  }
  private withSharedBlacklists(profile: CareerProfile): CareerProfile {
    const temporary = this.commonTemporaryBlacklist();
    return {
      ...profile,
      label: profile.label || profile.preferredName || profile.name,
      globalBlacklist: this.globalBlacklist(),
      blacklist:
        temporary === undefined
          ? profile.blacklist
          : [
              ...profile.blacklist.filter(
                (block) => block.scope !== "temporary",
              ),
              ...temporary.map((company) => ({
                company,
                until: "",
                reason: "Common temporary blacklist",
                scope: "temporary" as const,
              })),
            ],
    };
  }
  profiles(): CareerProfile[] {
    const saved = this.db.connection.prepare("SELECT data FROM career_settings WHERE key='workspace:preferences'").get();
    const order: string[] = saved ? JSON.parse(String(saved.data)).profileOrder || [] : [];
    const rank = new Map(order.map((id, index) => [id, index]));
    return this.db.connection
      .prepare(
        "SELECT data FROM career_profiles ORDER BY json_extract(data,'$.createdAt') ASC, id ASC",
      )
      .all()
      .map((r) =>
        this.withSharedBlacklists(
          profileSchema.parse(
            ((raw) => ({
              ...raw,
              bidPrompt: raw.bidPrompt ?? raw.tailoringPrompt ?? "",
              salaryPrompt: raw.aiRequests ? raw.salaryPrompt : salaryPromptForEditing(raw.salaryPrompt),
            }))(JSON.parse(String(r.data))),
          ),
        ),
      ).sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
  }
  profile(id: string) {
    const row = this.db.connection
      .prepare("SELECT data FROM career_profiles WHERE id=?")
      .get(id);
    if (!row) throw new Error("Profile not found.");
    return this.withSharedBlacklists(
      profileSchema.parse(
        ((raw) => ({
          ...raw,
          bidPrompt: raw.bidPrompt ?? raw.tailoringPrompt ?? "",
          salaryPrompt: raw.aiRequests ? raw.salaryPrompt : salaryPromptForEditing(raw.salaryPrompt),
        }))(JSON.parse(String(row.data))),
      ),
    );
  }
  profileDataWarnings(id: string): string[] {
    const row = this.db.connection.prepare("SELECT json_extract(data,'$.timezone') AS timezone FROM career_profiles WHERE id=?").get(id);
    const value = row?.timezone;
    if (typeof value !== "string" || !value.trim()) return [];
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return [];
    } catch {
      const resolved = normalizeProfileTimezone(value);
      return [`Saved time zone "${value}" was interpreted as ${resolved}. Other profile data is still available. Review the time zone or refresh Info from Google Sheets.`];
    }
  }
  saveProfile(input: CareerProfile, privateData?: PrivateProfile) {
    return this.prepareProfileSave(input, privateData)();
  }
  /** Validate, serialize and encrypt before acquiring a SQLite writer lock. */
  prepareProfileSave(input: CareerProfile, privateData?: PrivateProfile) {
    const p = profileSchema.parse({ ...input, updatedAt: Date.now() });
    p.globalBlacklist = [];
    if (this.commonTemporaryBlacklist() !== undefined)
      p.blacklist = p.blacklist.filter((block) => block.scope !== "temporary");
    if (privateData)
      p.ssnLast4 = privateSchema.parse(privateData).ssn.slice(-4);
    const old = this.db.connection
      .prepare("SELECT private_data,data FROM career_profiles WHERE id=?")
      .get(p.id);
    if (!p.label) {
      const previous = old?.data ? JSON.parse(String(old.data)) : undefined;
      p.label =
        previous?.label ||
        previous?.preferredName ||
        previous?.name ||
        p.preferredName ||
        p.name;
    }
    const encrypted =
      privateData === undefined
        ? String(old?.private_data || "")
        : this.cipher.seal(JSON.stringify(privateSchema.parse(privateData)));
    const serialized = JSON.stringify(p);
    return () => {
      this.db.connection
        .prepare(
          "INSERT INTO career_profiles(id,data,private_data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,private_data=excluded.private_data",
        )
        .run(p.id, serialized, encrypted);
      return p;
    };
  }

  privateProfile(id: string) {
    this.profile(id);
    const r = this.db.connection
      .prepare("SELECT private_data FROM career_profiles WHERE id=?")
      .get(id);
    return privateSchema.parse(
      r?.private_data
        ? JSON.parse(this.cipher.open(String(r.private_data)))
        : {},
    );
  }
  deleteProfile(id: string) {
    this.profile(id);
    this.db.transaction(() => {
      this.db.connection
        .prepare("DELETE FROM career_profiles WHERE id=?")
        .run(id);
      this.removeSecret("google:" + id);
      for (const secret of this.secretKeys("career-notifications:" + id + ":")) this.removeSecret(secret);
      this.db.connection
        .prepare("DELETE FROM career_settings WHERE key IN (?,?)")
        .run("deleted-jobs:" + id, "career-notifications:" + id);
    });
  }
  applications(
    profileId: string,
    omitDescription = false,
    date?: string,
    currentIds?: string[],
  ): CareerApplication[] {
    this.profile(profileId);
    const where = ["profile_id=?"];
    const args = [profileId];
    if (date !== undefined) {
      where.push("json_extract(data,'$.date')=?");
      args.push(date);
    }
    if (currentIds) {
      if (!currentIds.length) return [];
      where.push("id IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify(currentIds));
    }
    return this.db.connection
      .prepare(
        `SELECT ${omitDescription ? "json_set(data,'$.description','')" : "data"} AS data FROM career_applications WHERE ${where.join(" AND ")} ORDER BY json_extract(data,'$.date') DESC,json_extract(data,'$.createdAt') DESC,rowid ASC`,
      )
      .all(...args)
      .map((r) => {
        const raw = JSON.parse(String(r.data));
        return applicationSchema.parse({
          ...raw,
          progress:
            raw.progress ||
            ([
              "Saved",
              "Preparing",
              "Ready",
              "Interview",
              "Offer",
              "Rejected",
              "Withdrawn",
            ].includes(raw.status)
              ? raw.status
              : "Saved"),
        });
      });
  }
  application(profileId: string, id: string, omitDescription = false) {
    const row = this.db.connection
      .prepare(
        `SELECT ${omitDescription ? "json_set(data,'$.description','')" : "data"} AS data FROM career_applications WHERE id=? AND profile_id=?`,
      )
      .get(id, profileId);
    if (!row) throw new Error("Application not found in this profile.");
    return applicationSchema.parse(JSON.parse(String(row.data)));
  }
  saveApplication(input: CareerApplication) {
    const a = applicationSchema.parse({ ...input, updatedAt: Date.now() });
    this.profile(a.profileId);
    const owner = this.db.connection
      .prepare("SELECT profile_id FROM career_applications WHERE id=?")
      .get(a.id);
    if (owner && owner.profile_id !== a.profileId)
      throw new Error("Application belongs to another profile.");
    this.db.connection
      .prepare(
        "INSERT INTO career_applications(id,profile_id,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(a.id, a.profileId, JSON.stringify(a));
    const deleted = this.deletedApplicationUrls(a.profileId);
    if (deleted.includes(a.url))
      this.setDeletedApplicationUrls(
        a.profileId,
        deleted.filter((url) => url !== a.url),
      );
    return a;
  }
  /** Update source metadata without reparsing large descriptions or profile HTML. */
  updateApplicationLocation(
    a: Pick<
      CareerApplication,
      "id" | "profileId" | "sheetTab" | "sheetRow" | "archived" | "excluded"
    >,
  ) {
    this.db.connection
      .prepare(
        "UPDATE career_applications SET data=json_set(data,'$.sheetTab',?,'$.sheetRow',?,'$.archived',json(?),'$.excluded',json(?),'$.updatedAt',?) WHERE id=? AND profile_id=?",
      )
      .run(
        a.sheetTab,
        a.sheetRow,
        JSON.stringify(a.archived),
        JSON.stringify(a.excluded),
        Date.now(),
        a.id,
        a.profileId,
      );
  }
  /** Clear only generation fields; never deserialize or rewrite the job description in JavaScript. */
  clearGenerationResults(
    profileId: string,
    rows: { id: string; sheetRow: number; sheetTab: string; generationStatus?: CareerApplication["generationStatus"] }[],
    kind: "salary" | "documents" | "all",
  ) {
    const patch: Record<string, unknown> = {
      processingStatus: "Ready",
      error: "",
      lastRunAt: 0,
    };
    if (kind !== "documents")
      Object.assign(patch, {
        salaryText: "",
        salaryMin: 0,
        salaryMax: 0,
        salarySource: "Not set",
        salaryExplanation: "",
      });
    if (kind !== "salary")
      Object.assign(patch, { resumeUrl: "", coverUrl: "" });
    const args = Object.entries(patch).flatMap(([key, value]) => [
      "$." + key,
      value,
    ]);
    const pairs = Object.keys(patch)
      .map(() => "?,?")
      .join(",");
    const update = this.db.connection.prepare(
      `UPDATE career_applications SET data=json_patch(json_set(data,${pairs},'$.sheetRow',?,'$.sheetTab',?,'$.updatedAt',?),?) WHERE id=? AND profile_id=?`,
    );
    this.db.transaction(() => {
      for (const row of rows)
        update.run(
          ...(args as any[]),
          row.sheetRow,
          row.sheetTab,
          Date.now(),
          JSON.stringify({generationStatus: row.generationStatus ?? null}),
          row.id,
          profileId,
        );
      if (kind !== "salary" && rows.length) {
        const ids = JSON.stringify(rows.map(row => row.id));
        const paths = this.db.connection.prepare(
          "SELECT json_extract(data,'$.resumePath') AS resume, json_extract(data,'$.coverPath') AS cover " +
          "FROM career_documents WHERE profile_id=? AND application_id IN (SELECT value FROM json_each(?))",
        ).all(profileId, ids);
        if (paths.length) {
          const folder = this.profile(profileId).outputFolder;
          const pending = this.pendingGeneratedFiles(profileId);
          for (const row of paths)
            for (const pdf of [row.resume, row.cover])
              if (typeof pdf === "string" && pdf && !Object.hasOwn(pending, pdf))
                pending[pdf] = folder;
          this.savePendingGeneratedFiles(profileId, pending);
        }
        this.db.connection.prepare(
          "DELETE FROM career_documents WHERE profile_id=? AND application_id IN (SELECT value FROM json_each(?))",
        ).run(profileId, ids);
      }
    });
  }
  pendingGeneratedFiles(profileId: string): Record<string, string> {
    const row = this.db.connection.prepare("SELECT data FROM career_settings WHERE key=?")
      .get("generated-file-cleanup:" + profileId);
    return row ? JSON.parse(String(row.data)) : {};
  }
  savePendingGeneratedFiles(profileId: string, files: Record<string, string>) {
    const key = "generated-file-cleanup:" + profileId;
    if (!Object.keys(files).length) {
      this.db.connection.prepare("DELETE FROM career_settings WHERE key=?").run(key);
      return;
    }
    this.db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data")
      .run(key, JSON.stringify(files));
  }
  referencedGeneratedPaths(): string[] {
    const rows = this.db.connection.prepare(
      "SELECT json_extract(data,'$.resumePath') AS resume, json_extract(data,'$.coverPath') AS cover FROM career_documents",
    ).all();
    return rows.flatMap(row => [row.resume, row.cover]).filter((file): file is string => typeof file === "string" && !!file);
  }
  deleteApplications(profileId: string, ids: string[]) {
    const owns = this.db.connection.prepare(
        "SELECT json_extract(data,'$.url') AS url FROM career_applications WHERE id=? AND profile_id=?",
      ),
      remove = this.db.connection.prepare(
        "DELETE FROM career_applications WHERE id=? AND profile_id=?",
      );
    const urls = this.deletedApplicationUrls(profileId);
    for (const id of ids) {
      const row = owns.get(id, profileId);
      if (!row) throw new Error("Application not found in this profile.");
      urls.push(String(row.url));
    }
    const serialized = JSON.stringify([...new Set(urls)]);
    this.db.transaction(() => {
      for (const id of ids) remove.run(id, profileId);
      this.db.connection
        .prepare(
          "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
        )
        .run("deleted-jobs:" + profileId, serialized);
    });
  }
  documents(profileId: string): CareerDocument[] {
    this.profile(profileId);
    return this.db.connection
      .prepare(
        "SELECT data FROM career_documents WHERE profile_id=? ORDER BY json_extract(data,'$.createdAt') DESC",
      )
      .all(profileId)
      .map((r) => documentSchema.parse(JSON.parse(String(r.data))));
  }
  document(id: string) {
    const row = this.db.connection
      .prepare("SELECT data FROM career_documents WHERE id=?")
      .get(id);
    if (!row) throw new Error("Generated document not found.");
    return documentSchema.parse(JSON.parse(String(row.data)));
  }
  documentDriveId(id: string, kind: "resume" | "cover", fileId: string) {
    const d = documentSchema.parse({
      ...this.document(id),
      [kind === "resume" ? "resumeDriveId" : "coverDriveId"]: fileId,
    });
    this.db.connection
      .prepare("UPDATE career_documents SET data=? WHERE id=?")
      .run(JSON.stringify(d), id);
  }
  saveDocument(input: CareerDocument) {
    const d = documentSchema.parse(input);
    this.application(d.profileId, d.applicationId);
    this.db.connection
      .prepare(
        "INSERT INTO career_documents(id,profile_id,application_id,data) VALUES(?,?,?,?)",
      )
      .run(d.id, d.profileId, d.applicationId, JSON.stringify(d));
    return d;
  }
  latestApplicationDocument(profileId:string,applicationId:string):CareerDocument|undefined {
    const row=this.db.connection.prepare(`
      SELECT data FROM career_documents WHERE profile_id=? AND application_id=?
      ORDER BY json_extract(data,'$.createdAt') DESC,rowid DESC LIMIT 1
    `).get(profileId,applicationId);
    return row?documentSchema.parse(JSON.parse(String(row.data))):undefined;
  }
  saveAtsAssessment(documentId:string,assessment:AtsAssessment) {
    const document=documentSchema.parse({...this.document(documentId),atsAssessment:assessment});
    this.db.connection.prepare("UPDATE career_documents SET data=? WHERE id=?").run(JSON.stringify(document),documentId);
    return assessment;
  }
  documentPaths(id: string, resumePath: string, coverPath: string) {
    const d = documentSchema.parse({
      ...this.document(id),
      resumePath,
      coverPath,
    });
    this.db.connection
      .prepare("UPDATE career_documents SET data=? WHERE id=?")
      .run(JSON.stringify(d), id);
  }
  templates(profileId: string): CareerTemplate[] {
    this.profile(profileId);
    return this.db.connection
      .prepare("SELECT data FROM career_templates WHERE profile_id=?")
      .all(profileId)
      .map((r) => {
        const template = templateSchema.parse(JSON.parse(String(r.data)));
        return {
          ...template,
          html: normalizeTemplate(template.html, template.kind),
        };
      });
  }
  saveTemplate(input: CareerTemplate) {
    const t = templateSchema.parse(input);
    this.profile(t.profileId);
    const owner = this.db.connection
      .prepare("SELECT profile_id FROM career_templates WHERE id=?")
      .get(t.id);
    if (owner && owner.profile_id !== t.profileId)
      throw new Error("Template belongs to another profile.");
    this.db.connection
      .prepare(
        "INSERT INTO career_templates(id,profile_id,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(t.id, t.profileId, JSON.stringify(t));
    return t;
  }
  deleteTemplate(profileId: string, id: string) {
    this.profile(profileId);
    this.db.connection
      .prepare("DELETE FROM career_templates WHERE id=? AND profile_id=?")
      .run(id, profileId);
  }
  secret(key: string) {
    const row = this.db.connection
      .prepare("SELECT value FROM career_secrets WHERE key=?")
      .get(key);
    return row ? this.cipher.open(String(row.value)) : "";
  }
  secretKeys(prefix: string) {
    return this.db.connection.prepare("SELECT key FROM career_secrets WHERE substr(key,1,?)=? ORDER BY key")
      .all(prefix.length,prefix).map(row=>String(row.key));
  }
  hasSecret(key: string) {
    return !!this.db.connection
      .prepare("SELECT 1 FROM career_secrets WHERE key=?")
      .get(key);
  }
  setSecret(key: string, value: string) {
    return this.prepareSecretSave(key, value)();
  }
  prepareSecretSave(key: string, value: string) {
    const encrypted = this.cipher.seal(value);
    return () => {
      this.db.connection
        .prepare(
          "INSERT INTO career_secrets(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .run(key, encrypted);
    };
  }
  removeSecret(key: string) {
    this.db.connection
      .prepare("DELETE FROM career_secrets WHERE key=?")
      .run(key);
  }
  config() {
    const r = this.db.connection
      .prepare("SELECT data FROM career_settings WHERE key='config'")
      .get();
    const value = r ? JSON.parse(String(r.data)) : {};
    const concurrency = careerGenerationConcurrencySchema.safeParse(Number(value.generationConcurrency));
    const profileConcurrency = careerGenerationConcurrencySchema.safeParse(value.profileConcurrency);
    const protection = value.generationProtectionByProfile;
    const overrides = protection && typeof protection === "object"
      ? Object.entries(protection).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean")
      : [];
    return {
      model: String(value.model || ""),
      lockSheetsDuringGeneration: value.lockSheetsDuringGeneration === true,
      ...(overrides.length ? { generationProtectionByProfile: Object.fromEntries(overrides) } : {}),
      profileConcurrency: profileConcurrency.success ? profileConcurrency.data : defaultCareerProfileConcurrency,
      generationConcurrency: concurrency.success ? concurrency.data : 30,
    };
  }
  generationProtectionEnabled(profileId: string) {
    const config = this.config();
    return config.generationProtectionByProfile?.[profileId] ?? config.lockSheetsDuringGeneration;
  }
  saveConfig(value: Partial<ReturnType<CareerRepository["config"]>>) {
    this.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('config',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify({ ...this.config(), ...value }));
  }
}
export function strongPassword() {
  const groups = [
    "ABCDEFGHJKLMNPQRSTUVWXYZ",
    "abcdefghijkmnopqrstuvwxyz",
    "23456789",
    "@$!%*?&_#",
  ];
  const all = groups.join("");
  let password: string;
  do {
    const chars = groups.map((group) => group[randomInt(group.length)]);
    while (chars.length < 18) chars.push(all[randomInt(all.length)]);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    password = chars.join("");
  } while (/(.)\1\1/.test(password));
  return password;
}
