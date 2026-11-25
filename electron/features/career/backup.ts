import { callCalendarSchema } from "../../../shared/careerCalls";
import { z } from "zod";
import {
  profileSchema,
  applicationSchema,
  documentSchema,
  templateSchema,
} from "../../../shared/career";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import { careerNotificationsSchema } from "../../../shared/careerNotifications";

const preferenceKeys=['config','choice-catalog','workspace:preferences','common_temporary_blacklist','date-sync:on-change','copy-workflow:batch','url-cleaner:rules','bid-proof:config'] as const;
export const careerBackupSchema = z.object({
  callCalendar: callCalendarSchema.default({}),
  preferences:z.record(z.string(),z.unknown()).optional(),
  deletedJobs:z.record(z.string().uuid(),z.array(z.string().max(3000)).max(50000)).default({}),
  notifications: z.record(z.string().uuid(), careerNotificationsSchema).default({}),
  globalBlacklist: z.array(z.string().max(500)).max(5000).default([]),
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
export function calendarBackup(db:WorkspaceDatabase) {
  const data=db.connection.prepare("SELECT data FROM career_settings WHERE key='call-calendar'").get()?.data;
  return callCalendarSchema.parse(JSON.parse(String(data??"{}")));
}
export function restoreCallCalendar(db:WorkspaceDatabase,value:unknown) {
  db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-calendar',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data")
    .run(JSON.stringify(callCalendarSchema.parse(value)));
}
export function careerBackup(db: WorkspaceDatabase) {
  const data = (table: string) =>
    db.connection
      .prepare("SELECT data FROM " + table)
      .all()
      .map((r) => JSON.parse(String(r.data)));
  const preferences=Object.fromEntries(preferenceKeys.flatMap(key=>{
    const row=db.connection.prepare("SELECT data FROM career_settings WHERE key=?").get(key);
    return row?[[key,JSON.parse(String(row.data))]]:[];
  }));
  return careerBackupSchema.parse({
    preferences,
    callCalendar: calendarBackup(db),
    notifications: Object.fromEntries(db.connection.prepare("SELECT key,data FROM career_settings WHERE key LIKE 'career-notifications:%'").all()
      .map(row => [String(row.key).slice("career-notifications:".length), JSON.parse(String(row.data))])),
    deletedJobs:Object.fromEntries(db.connection.prepare("SELECT key,data FROM career_settings WHERE key LIKE 'deleted-jobs:%'").all().filter(row=>db.connection.prepare('SELECT 1 FROM career_profiles WHERE id=?').get(String(row.key).slice('deleted-jobs:'.length))).map(row=>[String(row.key).slice('deleted-jobs:'.length),JSON.parse(String(row.data))])),
    globalBlacklist: JSON.parse(
      String(
        db.connection
          .prepare(
            "SELECT data FROM career_settings WHERE key='global_blacklist'",
          )
          .get()?.data || "[]",
      ),
    ),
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
    [...Object.keys(value.deletedJobs), ...Object.keys(value.notifications)].some(id=>!profiles.has(id)) ||
    value.applications.some((a) => !profiles.has(a.profileId)) ||
    value.documents.some(
      (d) => applications.get(d.applicationId) !== d.profileId,
    ) ||
    value.templates.some((t) => !profiles.has(t.profileId))
  )
    throw new Error("Invalid career profile associations in backup.");
  db.connection.exec("DELETE FROM career_profiles;");
  db.connection.prepare("DELETE FROM career_settings WHERE key LIKE 'deleted-jobs:%'").run();
  for(const [id,urls] of Object.entries(value.deletedJobs))db.connection.prepare('INSERT INTO career_settings(key,data) VALUES(?,?)').run('deleted-jobs:'+id,JSON.stringify(urls));
  db.connection.prepare("DELETE FROM career_settings WHERE key LIKE 'career-notifications:%'").run();
  const saveNotifications = db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?)");
  for (const [id, rules] of Object.entries(value.notifications)) saveNotifications.run("career-notifications:" + id, JSON.stringify(rules));
  db.connection
    .prepare(
      "INSERT INTO career_settings(key,data) VALUES('global_blacklist',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
    )
    .run(JSON.stringify(value.globalBlacklist));
  restoreCallCalendar(db,value.callCalendar);
  if(value.preferences){
    const remove=db.connection.prepare("DELETE FROM career_settings WHERE key=?");
    const insert=db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?)");
    for(const key of preferenceKeys){
      remove.run(key);
      if(Object.hasOwn(value.preferences,key))insert.run(key,JSON.stringify(value.preferences[key]));
    }
  }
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
        JSON.stringify(profile),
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
