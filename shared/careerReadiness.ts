import {careerModelSelection,noteProvider,type NoteProvider} from "./noteProviders";
import type { CareerProfile } from "./career";

export interface CareerReadiness {
  salary: string[];
  documents: string[];
}

export function careerReadiness(
  profile: CareerProfile,
  config: { configuredProviders?: NoteProvider[]; poeConfigured: boolean; serviceAccountConfigured: boolean; model: string },
  templates: { id: string; profileId: string; kind: string }[],
): CareerReadiness {
  const common: string[] = [];
  if (profileReadOnly(profile)) common.push(`${profile.status} profiles are read-only. Change the profile status to enable changes and jobs.`);
  if (!profile.sheetId) common.push("Link a Google Sheet in Edit connection.");
  if (!config.serviceAccountConfigured) common.push("Add Google service-account credentials in Settings > Google.");

  const salary = [...common], documents = [...common];
  const checkModel=(model:string,errors:string[],label:string)=>{
    if(!model.trim()){errors.push("Select a "+label+" model in AI & templates.");return;}
    const provider=noteProvider(careerModelSelection(model));
    if(provider!=="local"&&!(config.configuredProviders?.includes(provider)??(provider==="poe"&&config.poeConfigured)))
      errors.push("Add the "+(provider==="poe"?"Poe":provider)+" API key in Settings > AI.");
  };
  checkModel(profile.salaryModel||profile.generationModel||config.model,salary,"salary");
  checkModel(profile.generationModel||config.model,documents,"resume & cover letter");
  const hasRequestPrompt = (kind: "salary" | "documents") => {
    const saved = profile.aiRequests?.[kind];
    const system = saved?.systemPrompt ?? [saved?.instructions, saved?.responsePrompt].filter(Boolean).join("\n\n");
    return system.trim() || saved?.userPrompt.trim();
  };
  if (!(profile.salaryPrompt.trim() || hasRequestPrompt("salary"))) salary.push("Add a salary generation prompt in AI & templates.");
  if (!(profile.tailoringPrompt.trim() || hasRequestPrompt("documents"))) documents.push("Add a resume & cover letter generation prompt in AI & templates.");
  for (const [kind, id] of [["resume", profile.defaultResumeTemplate], ["cover", profile.defaultCoverTemplate]])
    if (!templates.some(t => t.id === id && t.profileId === profile.id && t.kind === kind))
      documents.push(`Import and select a ${kind === "resume" ? "resume" : "cover letter"} HTML template in AI & templates.`);
  if (!profile.outputFolder.trim()) documents.push("Select a local output folder in Edit connection.");
  if (!profile.driveFolderId) documents.push("Set the matching Google Drive folder in Edit connection.");
  return { salary, documents };
}

export const workflowMissing = (readiness?: CareerReadiness) =>
  [...new Set([...(readiness?.salary || []), ...(readiness?.documents || [])])];

/** Automatic batch selection includes only active, linked, workflow-ready profiles. */
export const activeBatchProfiles = (
  profiles: CareerProfile[],
  readiness?: Record<string, CareerReadiness>,
) => profiles.filter(profile => profile.status === "Active" && !!profile.sheetId &&
  !workflowMissing(readiness?.[profile.id]).length);

export const profileReadOnly = (profile: Pick<CareerProfile, "status">) =>
  ["Paused", "Retired", "Archived"].includes(profile.status);
export function assertProfileWritable(profile: CareerProfile) {
  if (profileReadOnly(profile))
    throw new Error(`${profile.label || profile.name} is ${profile.status} and read-only. Change its status before editing or running jobs.`);
}
