import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { profileSchema, profileStates } from "../../shared/career";
import { careerReadiness, workflowMissing, activeBatchProfiles } from "../../shared/careerReadiness";

it("reports missing workflow settings and distinguishes salary from documents", () => {
  const p = profileSchema.parse({ id: randomUUID(), name: "Test", createdAt: 1, updatedAt: 1 });
  const missing = careerReadiness(p, { poeConfigured: false, serviceAccountConfigured: false, model: "" }, []);
  expect(workflowMissing(missing).join(" ")).toMatch(/Select a salary model/);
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

it("accepts explicit response-only instructions as a configured prompt", () => {
  const p = profileSchema.parse({ id: randomUUID(), name: "Test", salaryPrompt: "", createdAt: 1, updatedAt: 1,
    aiRequests: {
      salary: { inputs: [], instructions: "", userPrompt: "", responsePrompt: "Estimate pay and return JSON" },
      documents: { inputs: [], instructions: "", userPrompt: "", responsePrompt: "Create document content as JSON" },
    },
  });
  const ready = careerReadiness(p, { poeConfigured: true, serviceAccountConfigured: true, model: "model" }, []);
  expect(ready.salary.join(" ")).not.toContain("generation prompt");
  expect(ready.documents.join(" ")).not.toContain("generation prompt");
});

it("automatically selects only Active, linked profiles with complete setup without changing their own statuses", () => {
  const profiles=profileStates.map(status=>profileSchema.parse({id:randomUUID(),name:status,status,sheetId:"sheet",createdAt:1,updatedAt:1}));
  const active=profiles.find(p=>p.status==="Active")!;
  const incomplete=profileSchema.parse({...active,id:randomUUID(),name:"Missing setup"});
  const unlinked=profileSchema.parse({...active,id:randomUUID(),name:"No sheet",sheetId:""});
  expect(activeBatchProfiles([...profiles,incomplete,unlinked],{[incomplete.id]:{salary:[],documents:["Missing template"]}}).map(p=>p.id)).toEqual([active.id]);
  expect(profiles.map(p=>p.status)).toEqual([...profileStates]);
  expect(activeBatchProfiles(profiles.filter(p=>p.status!=="Active"))).toEqual([]);
});
