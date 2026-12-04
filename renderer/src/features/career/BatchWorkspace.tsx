import { useState } from "react";
import type { CareerReadiness } from "../../../../shared/careerReadiness";
import type {
  CareerApplication,
  CareerJobScope,
  CareerRuleJob,
  CareerFormattingUpdate,
  CareerProfile,
  CareerBatchTask,
} from "../../../../shared/career";
import { profileToday } from "../../../../shared/careerWorkbook";
import { SheetJobs } from "./SheetJobs";
import type { Perform } from "./SheetSetup";
export function BatchWorkspace({
  profiles,
  visible,
  onJobScope,
  otherDateJobs,
  applications,
  tasks,
  busy,
  perform,
  refresh,
  onFormatting,
  autoWorkflowAfterCopy = false,
  syncOnDateChange = true,
  readiness,
  protectDuringGeneration = false,
  generationProtectionByProfile,
}: {
  protectDuringGeneration?: boolean;
  generationProtectionByProfile?: Record<string, boolean>;
  visible?: boolean;
  profiles: CareerProfile[];
  onJobScope: (scope: CareerJobScope, read?: boolean) => Promise<void>;
  otherDateJobs?: CareerRuleJob[];
  applications: CareerApplication[];
  tasks: CareerBatchTask[];
  busy: boolean;
  perform: Perform;
  refresh: (includeJobs?: boolean) => Promise<void>;
  onFormatting?: (updates: CareerFormattingUpdate[]) => void;
  autoWorkflowAfterCopy?: boolean;
  syncOnDateChange?: boolean;
  readiness?: Record<string, CareerReadiness>;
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
      <SheetJobs
        visible={visible}
        protectDuringGeneration={protectDuringGeneration}
        generationProtectionByProfile={generationProtectionByProfile}
        readiness={readiness}
        profiles={profiles}
        onJobScope={onJobScope}
        otherDateJobs={otherDateJobs}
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
