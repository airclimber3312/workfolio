import type { CareerBatchTask } from "../../../../shared/career";

const stageLabels: Record<string, string> = {
  "Links refreshed; generating and syncing results": "Coordinating workflow",
  "Waiting for Google Drive sync: resume": "Syncing resumes to Drive",
  "Waiting for Google Drive sync: cover letter": "Syncing cover letters to Drive",
  "Generating resume and cover letter": "Generating documents",
  "Publishing job processing status to Sheets": "Updating sheet status",
};

export function WorkflowActivity({ tasks, busy, onCancel }: {
  tasks: CareerBatchTask[];
  busy: boolean;
  onCancel: () => void;
}) {
  const running = tasks.filter(task => task.state === "Running");
  const stages = new Map<string, number>();
  for (const task of running) {
    const stage = task.stage?.trim() || "Starting";
    const label = stageLabels[stage] || stage;
    stages.set(label, (stages.get(label) || 0) + 1);
  }
  const ordered = [...stages].sort(([a, n], [b, m]) => m - n || a.localeCompare(b));
  return <section className="workflow-activity" aria-label="Workflow activity">
    <div className="workflow-activity-header">
      <div className="workflow-counts" role="status">
        <span><strong>{running.length}</strong> running</span>
        <span><strong>{tasks.length - running.length}</strong> queued</span>
      </div>
      <button type="button" disabled={busy} onClick={onCancel}>Cancel generation</button>
    </div>
    {ordered.length === 1 && <div className="workflow-single-stage" role="status">{ordered[0][0]}</div>}
    {ordered.length > 1 && <details className="workflow-stage-list">
      <summary>{ordered.length} active stages</summary>
      <dl>{ordered.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
    </details>}
  </section>;
}
