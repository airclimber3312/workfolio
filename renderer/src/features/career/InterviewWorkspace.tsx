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
    if (typeof window.desktop.careerInterviewProfiles !== "function") { setError("Restart Workfolio to load the independent calendar service."); return; }
    // Calendar profiles use their local service, independently of Sheets and AI.
    void window.desktop.careerInterviewProfiles().then(value => {
      if (alive) setProfiles(value);
    }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [attempt]);
  if (error) return <section className="card"><p role="alert">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></section>;
  if (!profiles) return <section className="card" role="status">Loading interview profiles...</section>;
  return <RenderErrorBoundary name="Interviews"><CallCalendar profiles={profiles}/></RenderErrorBoundary>;
}
