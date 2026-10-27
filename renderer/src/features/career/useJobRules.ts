import { useEffect, useState } from "react";
import type {
  CareerApplication,
  CareerProfile,
} from "../../../../shared/career";

/** Restriction checks must not pause navigation, typing or sheet loading. */
export function useJobRules(
  profiles: CareerProfile[],
  applications: CareerApplication[],
) {
  const [rules, setRules] = useState(new Map<string, string[]>());
  useEffect(() => {
    const worker = new Worker(
      new URL("./jobRules.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = ({ data }: MessageEvent<[string, string[]][]>) =>
      setRules(new Map(data));
    worker.postMessage({
      profiles,
      // Descriptions and generated document content are not needed for rules.
      applications: applications.map(
        ({
          id,
          profileId,
          title,
          company,
          url,
          stack,
          excluded,
          createdAt,
        }) => ({
          id,
          profileId,
          title,
          company,
          url,
          stack,
          excluded,
          createdAt,
        }),
      ),
    });
    return () => worker.terminate();
  }, [profiles, applications]);
  return rules;
}
