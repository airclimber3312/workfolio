import { jobRuleReasons } from "../../../../shared/careerRules";
import type { CareerProfile } from "../../../../shared/career";

export type JobRulesRequest = {
  profiles: CareerProfile[];
  applications: (Parameters<typeof jobRuleReasons>[1][number] & {
    profileId: string;
  })[];
};

self.onmessage = ({ data }: MessageEvent<JobRulesRequest>) => {
  const grouped = new Map<string, JobRulesRequest["applications"]>();
  // Each profile's rows arrive together, avoiding repeated full-array scans.
  for (const profile of data.profiles) grouped.set(profile.id, []);
  for (const app of data.applications) grouped.get(app.profileId)?.push(app);
  self.postMessage(
    data.profiles.flatMap((profile) => [
      ...jobRuleReasons(profile, grouped.get(profile.id) || []),
    ]),
  );
};
