import { safeStorage } from "electron";
import { randomInt } from "node:crypto";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import {
  profileSchema,
  privateSchema,
  applicationSchema,
  documentSchema,
  templateSchema,
  type CareerProfile,
  type PrivateProfile,
  type CareerApplication,
  type CareerDocument,
  type CareerTemplate,
} from "../../../shared/career";

export interface Cipher {
  seal(value: string): string;
  open(value: string): string;
}
export const osCipher: Cipher = {
  seal(value) {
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
  profiles(): CareerProfile[] {
    return this.db.connection
      .prepare(
        "SELECT data FROM career_profiles ORDER BY json_extract(data,'$.updatedAt') DESC",
      )
      .all()
      .map((r) => profileSchema.parse(JSON.parse(String(r.data))));
  }
  profile(id: string) {
    const p = this.profiles().find((p) => p.id === id);
    if (!p) throw new Error("Profile not found.");
    return p;
  }
  saveProfile(input: CareerProfile, privateData?: PrivateProfile) {
    const p = profileSchema.parse({ ...input, updatedAt: Date.now() });
    const old = this.db.connection
      .prepare("SELECT private_data FROM career_profiles WHERE id=?")
      .get(p.id);
    const encrypted =
      privateData === undefined
        ? String(old?.private_data || "")
        : this.cipher.seal(JSON.stringify(privateSchema.parse(privateData)));
    this.db.connection
      .prepare(
        "INSERT INTO career_profiles(id,data,private_data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,private_data=excluded.private_data",
      )
      .run(p.id, JSON.stringify(p), encrypted);
    return p;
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
    });
  }
  applications(profileId: string): CareerApplication[] {
    this.profile(profileId);
    return this.db.connection
      .prepare(
        "SELECT data FROM career_applications WHERE profile_id=? ORDER BY json_extract(data,'$.date') DESC,json_extract(data,'$.createdAt') DESC",
      )
      .all(profileId)
      .map((r) => applicationSchema.parse(JSON.parse(String(r.data))));
  }
  application(profileId: string, id: string) {
    const a = this.applications(profileId).find((a) => a.id === id);
    if (!a) throw new Error("Application not found in this profile.");
    return a;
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
    return a;
  }
  deleteApplications(profileId: string, ids: string[]) {
    this.db.transaction(() => {
      for (const id of ids) {
        this.application(profileId, id);
        this.db.connection
          .prepare(
            "DELETE FROM career_applications WHERE id=? AND profile_id=?",
          )
          .run(id, profileId);
      }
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
  templates(profileId: string): CareerTemplate[] {
    this.profile(profileId);
    return this.db.connection
      .prepare("SELECT data FROM career_templates WHERE profile_id=?")
      .all(profileId)
      .map((r) => templateSchema.parse(JSON.parse(String(r.data))));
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
  hasSecret(key: string) {
    return !!this.db.connection
      .prepare("SELECT 1 FROM career_secrets WHERE key=?")
      .get(key);
  }
  setSecret(key: string, value: string) {
    this.db.connection
      .prepare(
        "INSERT INTO career_secrets(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(key, this.cipher.seal(value));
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
    return r
      ? (JSON.parse(String(r.data)) as {
          model: string;
          googleClientId: string;
        })
      : { model: "", googleClientId: "" };
  }
  saveConfig(value: { model: string; googleClientId: string }) {
    this.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('config',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(value));
  }
}
export function strongPassword() {
  const groups = [
    "ABCDEFGHJKLMNPQRSTUVWXYZ",
    "abcdefghijkmnopqrstuvwxyz",
    "23456789",
    "!@#$%&*+-=?",
  ];
  const all = groups.join(""),
    chars = groups.map((g) => g[randomInt(g.length)]);
  while (chars.length < 24) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
