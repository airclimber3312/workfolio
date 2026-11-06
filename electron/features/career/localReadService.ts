import { z } from "zod";
import { careerJobPreferencesSchema } from "../../../shared/careerJobPreferences";
import { defaultUrlCleanerRules } from "../../../shared/careerUrlCleaner";
import type { CareerRepository } from "./repository";

export const urlCleanerSchema = z.object({
  parameters: z.array(z.string().trim().min(1).max(128).refine(
    value => !/[&=#\s]/.test(value),
    "Use a parameter name or wildcard, without &, =, # or spaces.",
  )).max(200),
  removeTrailingSlash: z.boolean(),
});

export function readUrlCleanerRules(repo: CareerRepository) {
  const row = repo.db.connection.prepare("SELECT data FROM career_settings WHERE key='url-cleaner:rules'").get();
  return row ? urlCleanerSchema.parse(JSON.parse(String(row.data))) : defaultUrlCleanerRules;
}

/** These reads must never start sheet requests, migrations, writes or generation. */
export function registerCareerLocalReads(handle: (name: string, callback: (...args: any[]) => any) => void, repo: CareerRepository) {
  handle("career:private", value => repo.privateProfile(z.string().uuid().parse(value)));
  handle("career:jobs:preferences", value => {
    let key = "jobs:preferences:batch";
    if (value !== undefined) {
      const id = z.string().uuid().parse(value);
      repo.profile(id);
      key = "jobs:preferences:profile:" + id;
    }
    const row = repo.db.connection.prepare("SELECT data FROM career_settings WHERE key=?").get(key);
    return careerJobPreferencesSchema.parse(row ? JSON.parse(String(row.data)) : {});
  });
  handle("career:urls:rules", () => readUrlCleanerRules(repo));
}
