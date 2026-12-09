import type { CareerApplication, CareerBatchTask } from "./career";

export const generationSteps = ["salary", "tailor"] as const;
export type GenerationStep = typeof generationSteps[number];

const hasValue = (value: string) => !/^(?:[?\s\-–—]*|n\/?a|null|undefined)$/i.test(value.trim());

export function hasGenerationResult(app: CareerApplication, step: GenerationStep) {
  return step === "salary"
    ? app.salaryMin > 0 || app.salaryMax > 0 || hasValue(app.salaryText)
    : hasValue(app.resumeUrl) && hasValue(app.coverUrl);
}

export function generationStepStatus(app: CareerApplication, step: GenerationStep, task?: CareerBatchTask) {
  if (app.processingStatus === "Not Valid" || task?.state === "Not Valid") return "Not Valid";
  switch (task?.state) {
    case "Queued": return "Queued";
    case "Running": return "In progress";
    case "Error": return "Failed";
    case "Cancelled": return "Cancelled";
  }
  if (task?.awaitingResultSync) return "In progress";
  if (hasGenerationResult(app, step)) return "Done";
  if (task?.state === "Done" || app.processingStatus === "Done") return "Missing";
  return app.processingStatus === "Failed" && !task ? "Failed" : "Ready";
}
