import { useEffect, useState } from "react";
import type { CareerProfile } from "../../../../shared/career";
import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import { CallCalendar } from "./CallCalendar";

export function InterviewWorkspace() {
  const [profiles, setProfiles] = useState<CareerProfile[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setError("");
    // This snapshot reads local profile metadata; it does not sync Sheets.
    void window.desktop.careerSnapshot(undefined, { includeApplications: false }).then(value => {
      if (alive) setProfiles(value.profiles);
    }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [attempt]);
  if (error) return <section className="card"><p role="alert">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></section>;
  if (!profiles) return <section className="card" role="status">Loading interview profiles...</section>;
  return <RenderErrorBoundary name="Interviews"><CallCalendar profiles={profiles}/></RenderErrorBoundary>;
}
