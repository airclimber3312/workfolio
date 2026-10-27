import { useEffect, useRef, useState } from "react";
import {
  defaultCareerJobPreferences,
  type CareerJobPreferences,
} from "../../../../shared/careerJobPreferences";

export function useJobPreferences(profile?: string) {
  const scope = profile || "batch";
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [record, setRecord] = useState({
    scope: "",
    values: defaultCareerJobPreferences,
    ready: false,
    error: "",
  });
  useEffect(() => {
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
    };
  }, [profile, scope]);
  const update = (key: keyof CareerJobPreferences, value: boolean) => {
    if (record.scope !== scope || !record.ready) return;
    setRecord((previous) => ({
      ...previous,
      values: { ...previous.values, [key]: value },
      error: "",
    }));
    void window.desktop
      .careerSaveJobPreferences(profile, { [key]: value })
      .catch((error) => {
        if (currentScope.current === scope)
          setRecord((previous) => ({
            ...previous,
            error: "Could not save job options: " + error.message,
          }));
      });
  };
  return {
    preferences:
      record.scope === scope ? record.values : defaultCareerJobPreferences,
    ready: record.scope === scope && record.ready,
    error: record.scope === scope ? record.error : "",
    update,
  };
}
