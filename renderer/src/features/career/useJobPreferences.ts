import { useEffect, useRef, useState } from "react";
import {
  defaultCareerJobPreferences,
  type CareerJobPreferences,
} from "../../../../shared/careerJobPreferences";

export function useJobPreferences(profile?: string) {
  const scope = profile || "batch";
  const pending = useRef(new Set<keyof CareerJobPreferences>());
  const [record, setRecord] = useState({
    scope: "",
    values: defaultCareerJobPreferences,
    ready: false,
    error: "",
  });
  useEffect(() => {
    const requests = new Set<keyof CareerJobPreferences>();
    pending.current = requests;
    let active = true;
    void window.desktop
      .careerReadJobPreferences(profile)
      .then((values) => {
        if (active) setRecord({ scope, values, ready: true, error: "" });
      })
      .catch((error) => {
        if (active)
          setRecord({
            scope,
            values: defaultCareerJobPreferences,
            ready: true,
            error: "Could not load saved job options: " + error.message,
          });
      });
    return () => {
      active = false;
      requests.clear();
    };
  }, [profile, scope]);
  const update = (key: keyof CareerJobPreferences, value: boolean) => {
    const requests = pending.current;
    if (record.scope !== scope || !record.ready || requests.has(key)) return;
    requests.add(key);
    const saved = record.values[key];
    setRecord((previous) => ({
      ...previous,
      values: { ...previous.values, [key]: value },
      error: "",
    }));
    void window.desktop
      .careerSaveJobPreferences(profile, { [key]: value })
      .catch((error) => {
        if (requests.has(key))
          setRecord((previous) => ({
            ...previous,
            values: { ...previous.values, [key]: saved },
            error: "Could not save job options: " + error.message,
          }));
      })
      .finally(() => requests.delete(key));
  };
  return {
    preferences:
      record.scope === scope ? record.values : defaultCareerJobPreferences,
    ready: record.scope === scope && record.ready,
    error: record.scope === scope ? record.error : "",
    update,
  };
}
