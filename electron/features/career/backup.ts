import { z } from "zod";
import {
  profileSchema,
  applicationSchema,
  documentSchema,
  templateSchema,
} from "../../../shared/career";
import type { WorkspaceDatabase } from "../../infrastructure/database";

export const careerBackupSchema = z.object({
  profiles: z
    .array(
      z.object({
        profile: profileSchema,
        privateData: z.string().max(1000000),
      }),
    )
    .max(10000),
  applications: z.array(applicationSchema).max(200000),
  documents: z.array(documentSchema).max(200000),
  templates: z.array(templateSchema).max(10000),
});
export function careerBackup(db: WorkspaceDatabase) {
  const data = (table: string) =>
    db.connection
      .prepare("SELECT data FROM " + table)
      .all()
      .map((r) => JSON.parse(String(r.data)));
  return careerBackupSchema.parse({
    profiles: db.connection
      .prepare("SELECT data,private_data FROM career_profiles")
      .all()
      .map((r) => ({
        profile: JSON.parse(String(r.data)),
        privateData: String(r.private_data),
      })),
    applications: data("career_applications"),
    documents: data("career_documents"),
    templates: data("career_templates"),
  });
}
export function restoreCareer(
  db: WorkspaceDatabase,
  input: z.infer<typeof careerBackupSchema>,
) {
  const value = careerBackupSchema.parse(input),
    profiles = new Set(value.profiles.map((x) => x.profile.id)),
    applications = new Map(value.applications.map((x) => [x.id, x.profileId]));
  if (
    profiles.size !== value.profiles.length ||
    applications.size !== value.applications.length
  )
    throw new Error("Duplicate career IDs in backup.");
  if (
    value.applications.some((a) => !profiles.has(a.profileId)) ||
    value.documents.some(
      (d) => applications.get(d.applicationId) !== d.profileId,
    ) ||
    value.templates.some((t) => !profiles.has(t.profileId))
  )
    throw new Error("Invalid career profile associations in backup.");
  db.connection.exec("DELETE FROM career_profiles;");
  // OAuth sessions are deliberately never restored or backed up.
  db.connection
    .prepare("DELETE FROM career_secrets WHERE key LIKE 'google:%'")
    .run();
  for (const { profile, privateData } of value.profiles)
    db.connection
      .prepare(
        "INSERT INTO career_profiles(id,data,private_data) VALUES(?,?,?)",
      )
      .run(
        profile.id,
        JSON.stringify({ ...profile, workbookApproved: false }),
        privateData,
      );
  for (const a of value.applications)
    db.connection
      .prepare(
        "INSERT INTO career_applications(id,profile_id,data) VALUES(?,?,?)",
      )
      .run(a.id, a.profileId, JSON.stringify(a));
  for (const d of value.documents)
    db.connection
      .prepare(
        "INSERT INTO career_documents(id,profile_id,application_id,data) VALUES(?,?,?,?)",
      )
      .run(d.id, d.profileId, d.applicationId, JSON.stringify(d));
  for (const t of value.templates)
    db.connection
      .prepare("INSERT INTO career_templates(id,profile_id,data) VALUES(?,?,?)")
      .run(t.id, t.profileId, JSON.stringify(t));
}
