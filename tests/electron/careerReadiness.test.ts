import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { profileSchema } from "../../shared/career";
import { careerReadiness, workflowMissing } from "../../shared/careerReadiness";

it("reports missing workflow settings and distinguishes salary from documents", () => {
  const p = profileSchema.parse({ id: randomUUID(), name: "Test", createdAt: 1, updatedAt: 1 });
  const missing = careerReadiness(p, { poeConfigured: false, serviceAccountConfigured: false, model: "" }, []);
  expect(workflowMissing(missing).join(" ")).toMatch(/Poe API key/);
  expect(missing.documents.join(" ")).toMatch(/prompt/);
  expect(missing.documents.join(" ")).toMatch(/resume HTML template/);
  expect(missing.salary.join(" ")).not.toMatch(/HTML template|output folder/);
  const configured = { ...p, sheetId: "sheet", salaryPrompt: "Estimate salary", tailoringPrompt: "Generate documents", outputFolder: "C:\\Output", driveFolderId: "folder", defaultResumeTemplate: randomUUID(), defaultCoverTemplate: randomUUID() };
  const config = { poeConfigured: true, serviceAccountConfigured: true, model: "test-model" };
  const templates = [{ id: configured.defaultResumeTemplate, profileId: p.id, kind: "resume" }, { id: configured.defaultCoverTemplate, profileId: p.id, kind: "cover" }];
  expect(workflowMissing(careerReadiness(configured, config, templates))).toEqual([]);
  expect(careerReadiness(configured, config, templates.map(t => ({...t, profileId: randomUUID()}))).documents).toHaveLength(2);
  expect(careerReadiness({...configured, salaryPrompt: " "}, config, templates).salary).toEqual(["Add a salary generation prompt in AI & templates."]);
});
