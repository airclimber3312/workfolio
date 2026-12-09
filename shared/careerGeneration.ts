import type { CareerApplication, CareerBatchTask } from "./career";

export const generationSteps = ["salary", "tailor"] as const;
export type GenerationStep = typeof generationSteps[number];
export const generationStepStatuses = ["Ready", "Queued", "In progress", "Done", "Failed", "Missing", "Cancelled", "Not Valid"] as const;
export type GenerationStepStatus = typeof generationStepStatuses[number];
export type GenerationStepStatuses = Record<GenerationStep, GenerationStepStatus>;
export const generationStepLabels = {tailor: "Resume / cover letter", salary: "Salary"};

export function formatGenerationStatus(statuses: GenerationStepStatuses) {
  return `${generationStepLabels.tailor}: ${statuses.tailor}\n${generationStepLabels.salary}: ${statuses.salary}`;
}

export function parseGenerationStatus(value: unknown): GenerationStepStatuses | undefined {
  if (typeof value !== "string") return;
  const lines = value.trim().split(/\r?\n/);
  if (lines.length !== 2) return;
  const read = (step: GenerationStep) => {
    const prefix = generationStepLabels[step].toLowerCase() + ":";
    const line = lines.find(line => line.trimStart().toLowerCase().startsWith(prefix));
    const status = line?.trimStart().slice(prefix.length).trim().toLowerCase();
    return generationStepStatuses.find(item => item.toLowerCase() === status);
  };
  const tailor = read("tailor");
  const salary = read("salary");
  if (tailor && salary) return {tailor, salary};
}

const hasValue = (value: string) => !/^(?:[?\s\-–—]*|n\/?a|null|undefined)$/i.test(value.trim());

export function hasGenerationResult(app: CareerApplication, step: GenerationStep) {
  return step === "salary"
    ? app.salaryMin > 0 || app.salaryMax > 0 || hasValue(app.salaryText)
    : hasValue(app.resumeUrl) && hasValue(app.coverUrl);
}

export function generationStepStatus(app: CareerApplication, step: GenerationStep, task?: CareerBatchTask): GenerationStepStatus {
  if (app.processingStatus === "Not Valid" || task?.state === "Not Valid") return "Not Valid";
  switch (task?.state) {
    case "Queued": return "Queued";
    case "Running": return "In progress";
    case "Error": return "Failed";
    case "Cancelled": return "Cancelled";
  }
  if (task?.awaitingResultSync) return "In progress";
  const saved = app.generationStatus?.[step];
  if (!task && saved && saved !== "Done" && saved !== "Missing" && saved !== "Ready") return saved;
  if (hasGenerationResult(app, step)) return "Done";
  if (task?.state === "Done" || saved === "Done" || saved === "Missing" || app.processingStatus === "Done") return "Missing";
  if (saved === "Ready") return "Ready";
  return app.processingStatus === "Failed" && !task ? "Failed" : "Ready";
}

export function jobGenerationStatuses(
  app: CareerApplication,
  tasks: Partial<Record<GenerationStep, CareerBatchTask>> = {},
): GenerationStepStatuses {
  return {tailor: generationStepStatus(app, "tailor", tasks.tailor), salary: generationStepStatus(app, "salary", tasks.salary)};
}
