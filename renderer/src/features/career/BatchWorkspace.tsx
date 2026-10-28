import { useState } from "react";
import type {
  CareerApplication,
  CareerFormattingUpdate,
  CareerProfile,
  CareerBatchTask,
} from "../../../../shared/career";
import { profileToday } from "../../../../shared/careerWorkbook";
import { SheetJobs } from "./SheetJobs";
import type { Perform } from "./SheetSetup";
export function BatchWorkspace({
  profiles,
  applications,
  tasks,
  busy,
  perform,
  refresh,
  onFormatting,
  autoWorkflowAfterCopy = false,
  syncOnDateChange = true,
}: {
  profiles: CareerProfile[];
  applications: CareerApplication[];
  tasks: CareerBatchTask[];
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  onFormatting?: (updates: CareerFormattingUpdate[]) => void;
  autoWorkflowAfterCopy?: boolean;
  syncOnDateChange?: boolean;
}) {
  const [date, setDate] = useState(() =>
    profileToday(
      profiles[0] || {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    ),
  );
  return (
    <>
      <div className="button-row">
        <button
          disabled={
            busy ||
            !date ||
            !profiles.length ||
            tasks.some(
              (t) =>
                profiles.some((p) => p.id === t.profileId) &&
                ["Queued", "Running"].includes(t.state),
            )
          }
          onClick={() =>
            void perform("Selected date refreshed.", async () => {
              for (const profile of profiles)
                await window.desktop.careerSyncDate(profile.id, date);
              await refresh();
            })
          }
        >
          Refresh selected date
        </button>
      </div>
      <SheetJobs
        profiles={profiles}
        applications={applications}
        tasks={tasks}
        busy={busy}
        perform={perform}
        refresh={refresh}
        onFormatting={onFormatting}
        selectedDate={date}
        onDateChange={setDate}
        batchAutoWorkflowAfterCopy={autoWorkflowAfterCopy}
        syncOnDateChange={syncOnDateChange}
      />
    </>
  );
}
