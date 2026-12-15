import { validTemplateKey, protectedTemplateKeys } from "./careerTemplateData";
import { defaultSalaryPrompt } from "./careerSalaryPrompt";
import { profileFieldsSchema, extraFieldValuesSchema } from "./careerProfileFields";
import { aiRequestsSchema } from "./careerAIRequest";
import { normalizeProfileTimezone } from "./careerTimezones";
import { normalizeWorkAuthorization } from "./careerIdentity";
import { generationStepStatuses, parseGenerationStatus } from "./careerGeneration";
import { z } from "zod";
import type { CareerNotifications, CareerNotificationSettings, NotificationProvider } from "./careerNotifications";

const text = z.string().max(10000),
  short = z.string().trim().max(500),
  linkText = z.string().max(50000);
export const careerGenerationConcurrencySchema = z.number().int().positive().safe();
export const defaultCareerProfileConcurrency = 10;
export const careerProfileRateLimitThreshold = 5;
const templateSelection = z.union([z.literal(""), z.string().uuid()]).default("");
export const profileGenerationSettingsSchema = z.object({
  aiRequests: aiRequestsSchema.optional(),
  salaryCurrencies: z.array(z.string().regex(/^[A-Z]{3}$/)).max(100).optional(),
  generationModel: short.default(""),
  salaryModel: short.default(""),
  tailoringPrompt: z.string().max(100000).default(""),
  salaryPrompt: z.string().max(100000).default(defaultSalaryPrompt),
  tailoringPromptName: short.default(""),
  salaryPromptName: short.default(""),
  defaultResumeTemplate: templateSelection,
  defaultCoverTemplate: templateSelection,
});
const dateValue = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + "T00:00:00Z");
    return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
  }, "Use a valid calendar date.");
export const profileStates = [
  "Preparing",
  "Ready",
  "Active",
  "Paused",
  "Retired",
  "Archived",
] as const;
export const applicationStates = [
  "Not Applied",
  "Limit reached for application",
  "Expired",
  "Application was flagged Spam",
  "Indeed violation",
  "Already Applied",
  "Site maintenance",
  "Need 2 refs",
  "Need Video Recording",
  "Saved",
  "Preparing",
  "Ready",
  "Applied",
  "Interview",
  "Offer",
  "Rejected",
  "Withdrawn",
  "Invalid",
] as const;
export const applyStatuses = [
  "Applied",
  "Not Applied",
  "Invalid",
  "Limit reached for application",
  "Expired",
  "Application was flagged Spam",
  "Indeed violation",
  "Already Applied",
  "Site maintenance",
  "Need 2 refs",
  "Need Video Recording",
] as const;
export const careerProgress = [
  "Saved",
  "Preparing",
  "Ready",
  "Interview",
  "Offer",
  "Rejected",
  "Withdrawn",
] as const;
export const defaultResumeTypes = [
  ".NET",
  "Frontend",
  "Golang",
  "Java",
  "Mobile",
  "Node.js",
  "PHP",
  "Python",
  "Ruby",
  "Not Valid",
  "React",
  "Angular",
  "Data",
  "AI",
  "Vue",
  "DevOps",
];
export type BidProofEntry={id:string;company:string;title:string;sheetTab:string;sheetRow:number;url:string;hasDescription:boolean;proof:string[]};
export type BidProofInventory={folder:string;entries:BidProofEntry[];excluded:number;duplicates:number;unmatched:string[];unreadable:string[]};
export type GeneratedDocumentSummary={id:string;applicationId:string;title:string;company:string;date:string;createdAt:number;atsScore?:number|null};
export type GeneratedDocumentPreview={resumeHtml:string;coverHtml:string;resumePdfUrl?:string;coverPdfUrl?:string};
const atsPoints=z.array(z.string().trim().min(1).max(600)).max(8);
export const atsAssessmentSchema=z.object({
  score:z.number().int().min(0).max(100),
  summary:z.string().trim().min(1).max(1800),
  strengths:atsPoints,
  gaps:atsPoints,
  recommendations:atsPoints,
});
const savedAtsAssessmentSchema=atsAssessmentSchema.extend({
  model:z.string().min(1),
  evaluatedAt:z.number(),
  inputHash:z.string(),
});
export type AtsAssessment=z.infer<typeof savedAtsAssessmentSchema>;
export type CareerChoices = { resumeTypes: string[]; applyStatuses: string[] };
export const profileDocumentSchema = z.object({
  id: z.string().uuid(),
  name: short.min(1),
  kind: z.enum(["html", "pdf"]),
  importedAt: z.number(),
  warnings: z.array(short).max(20).default([]),
  previewVersion: z.number().int().optional(),
});
export type ProfileDocument = z.infer<typeof profileDocumentSchema>;
export const templateFieldSchema = z.object({
  key: z
    .string()
    .refine(
      (key) => validTemplateKey(key) && !protectedTemplateKeys.includes(key),
      "Use a unique camelCase key that is not a linked Contact field or today.",
    ),
  value: z.string().max(100000),
});
export const profileSchema = z.preprocess((value)=>{
  if(!value||typeof value!=="object"||Array.isArray(value))return value;
  const raw=value as Record<string,any>;
  const migrated={...raw};
  for (const key of ["citizenship", "county", "transgender", "sexualOrientation", "veteranStatus", "disability"]) {
    if (Array.isArray(migrated.fieldDefinitions) && migrated.fieldDefinitions.some((f:any)=>f?.key===key&&f.source==="custom")) {
      migrated[key] ??= raw.extraFields?.[key];
      migrated.fieldDefinitions=migrated.fieldDefinitions.map((f:any)=>f?.key===key?{...f,source:"profile",private:false}:f);
      migrated.extraFields={...migrated.extraFields};
      delete migrated.extraFields[key];
    }
  }
  // Enable the requested Sex sync once; later Field setup changes remain editable.
  if (!raw.identitySyncVersion && Array.isArray(migrated.fieldDefinitions)) {
    migrated.fieldDefinitions = migrated.fieldDefinitions.map((f:any) =>
      f?.key === "sex" && f.source === "profile" ? { ...f, sync: true } : f);
  }
  // Apply the requested layout once; subsequent Field setup reordering remains editable.
  if (!raw.profileLayoutVersion && Array.isArray(migrated.fieldDefinitions)) {
    const fields=[...migrated.fieldDefinitions];
    const citizen=fields.findIndex((f:any)=>f?.key==="citizenship");
    if(citizen>=0&&fields.some((f:any)=>f?.key==="mvr")) {
      const [field]=fields.splice(citizen,1);
      fields.splice(fields.findIndex((f:any)=>f?.key==="mvr"),0,field);
    }
    migrated.fieldDefinitions=fields;
  }
  if(Array.isArray(raw.templateFields)) {
    const names=["firstName","middleName","lastName","county"];
    for(const key of names)if(migrated[key]===undefined){const field=raw.templateFields.find((f:any)=>f?.key===key);if(field)migrated[key]=field.value;}
    migrated.templateFields=raw.templateFields.filter((f:any)=>!names.includes(f?.key));
  }
  return migrated;
},z.object({
  profileLayoutVersion: z.literal(1).default(1),
  identitySyncVersion: z.literal(1).default(1),
  fieldDefinitions: profileFieldsSchema.optional(),
  extraFields: extraFieldValuesSchema.default({}),
  ...profileGenerationSettingsSchema.shape,
  templateFields: z
    .array(templateFieldSchema)
    .max(200)
    .default([])
    .refine(
      (fields) => new Set(fields.map((f) => f.key)).size === fields.length,
      "Template field keys must be unique.",
    ),
  birthdaySyncFormat: z.enum(["month-day", "full"]).default("month-day"),
  outputFolder: z.string().max(4000).default(""),
  googleServiceAccount: z.string().email().or(z.literal("")).default(""),
  driveFolderId: z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .max(300)
    .default(""),
  stacksConfigured: z.boolean().default(false),
  resumeTypes: z
    .array(short)
    .max(500)
    .default([
      "Golang",
      "Java",
      "Node.js",
      "Python",
      "React",
      "Angular",
      "Data",
      "AI",
      "DevOps",
      "Not Valid",
    ]),
  applyStatusOptions: z
    .array(short)
    .max(500)
    .default([...applyStatuses]),
  bidPrompt: z.string().max(100000).default(""),
  bidProofFolder: z.string().max(4000).default(""),
  bidProofTemplate: z.string().trim().min(1).max(120).default("{month}-{date}"),
  autoWorkflowAfterCopy: z.boolean().default(false),
  id: z.string().uuid(),
  label: short.default(""),
  name: short.min(1),
  firstName: short.default(""),
  middleName: short.default(""),
  lastName: short.default(""),
  preferredName: short.default(""),
  status: z.enum(profileStates).default("Preparing"),
  email: short.default(""),
  phone: short.default(""),
  linkedin: linkText.default(""),
  github: linkText.default(""),
  sex: short.default("Male"),
  transgender: short.default("No").transform(value => value || "No"),
  sexualOrientation: short.default("Heterosexual / Straight").transform(value => value || "Heterosexual / Straight"),
  veteranStatus: short.default("Not a veteran").transform(value => value || "Not a veteran"),
  disability: short.default("No").transform(value => value || "No"),
  ethnicity: short.default("East Asian").transform(value =>
    !value || /^asian$/i.test(value) ? "East Asian" : value),
  citizenship: short.default("US Citizen").transform(normalizeWorkAuthorization),
  country: short.default("US"),
  street: short.default(""),
  city: short.default(""),
  county: short.default(""),
  state: short.default(""),
  postalCode: short.default(""),
  timezone: short.default("America/Los_Angeles").transform(normalizeProfileTimezone),
  currentCompany: short.default(""),
  summary: text.default(""),
  experience: text.default(""),
  employment: z
    .array(
      z.object({
        id: z.string().uuid(),
        company: short.min(1),
        role: short.min(1),
        dates: short,
        projectName: short.optional(),
        location: short.default(""),
        details: text.default(""),
      }),
    )
    .max(100)
    .default([]),
  educationRecords: z
    .array(
      z.object({
        id: z.string().uuid(),
        school: short.min(1),
        degree: short.default(""),
        discipline: short.default(""),
        dates: short.default(""),
      }),
    )
    .max(30)
    .default([]),
  degree: short.default(""),
  discipline: short.default(""),
  educationDates: short.default(""),
  ssnLast4: z
    .string()
    .regex(/^\d{0,4}$/)
    .default(""),
  education: text.default(""),
  skills: z.array(short).max(200).default([]),
  noticePeriod: short.default(""),
  addressHistory: text.default(""),
  references: text.default(""),
  profileDocuments: z.array(profileDocumentSchema).max(100).default([]),
  linkedinHtml: z.string().max(5_000_000).default(""),
  linkedinText: z.string().max(100000).default(""),
  salaryMin: z.number().nonnegative().default(0),
  salaryMax: z.number().nonnegative().default(0),
  hoursPerYear: z.number().min(1).max(10000).default(2080),
  bidRate: z.number().nonnegative().max(10000).default(0.05),
  payPeriodWeeks: z.union([z.literal(1), z.literal(2)]).default(1),
  payPeriodStart: z.union([z.literal(""), dateValue]).default(""),
  includeWeekends: z.boolean().default(false),
  paymentAdjustments: z
    .array(
      z.object({
        date: dateValue,
        count: z.number().int().min(-10000).max(10000),
      }),
    )
    .max(1000)
    .default([]),
  globalBlacklist: z.array(short.min(1)).max(5000).default([]),
  blacklist: z
    .array(
      z.object({
        company: short.min(1),
        until: z.union([z.literal(""), dateValue]).default(""),
        reason: short.default(""),
        scope: z.enum(["profile", "temporary"]).optional(),
      }),
    )
    .max(5000)
    .default([]),
  allowedStacks: z.array(short).max(200).default([]),
  sheetId: z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .max(200)
    .default(""),
  createdAt: z.number(),
  updatedAt: z.number(),
  lastSynced: z.number().optional(),
  syncError: short.default(""),
}));
export type CareerProfile = z.infer<typeof profileSchema>;
export const privateSchema = z.object({
  extraFields: extraFieldValuesSchema.default({}),
  ssn: short.default("").transform((v) => v.replace(/\D/g, "")),
  dlNumber: short.default(""),
  dlCountry: short.default("US"),
  dlState: short.default(""),
  dob: short.default(""),
  emailPassword: short.default(""),
  applicationPassword: short.default(""),
  mvr: text.default(""),
});
export type PrivateProfile = z.infer<typeof privateSchema>;
const normalizedChoice = (value: unknown, choices: readonly string[]) => {
  if (typeof value !== "string") return value;
  const cleaned = value.trim().replace(/\s+/g, " ");
  return (
    choices.find((choice) => choice.toLowerCase() === cleaned.toLowerCase()) ??
    value.trim()
  );
};
export const generationStatuses = [
  "Done",
  "Not Valid",
  "Failed",
  "Processing",
  "Pending",
  "Ready",
] as const;
export function normalizeGenerationStatus(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return "Ready";
  const steps = parseGenerationStatus(value);
  if (steps) {
    const values = [steps.tailor, steps.salary];
    if (values.includes("Not Valid")) return "Not Valid";
    if (values.includes("In progress")) return "Processing";
    if (values.includes("Queued")) return "Pending";
    if (values.includes("Failed") || values.includes("Missing")) return "Failed";
    return values.every(status => status === "Done") ? "Done" : "Ready";
  }
  const normalized = value.trim().replace(/\s+/g, " ");
  if (/^error$/i.test(normalized)) return "Failed";
  return (
    generationStatuses.find(
      (status) => status.toLowerCase() === normalized.toLowerCase(),
    ) || "Ready"
  );
}
export const applicationSchema = z.preprocess(
  (raw: any) =>
    raw && typeof raw === "object"
      ? {
          ...raw,
          status: normalizedChoice(raw.status, applicationStates),
          progress:
            normalizedChoice(raw.progress, careerProgress) ||
            (careerProgress.includes(
              normalizedChoice(raw.status, careerProgress) as any,
            )
              ? normalizedChoice(raw.status, careerProgress)
              : "Saved"),
          processingStatus: normalizeGenerationStatus(raw.processingStatus),
        }
      : raw,
  z.object({
    id: z.string().uuid(),
    profileId: z.string().uuid(),
    sheetTab: z.string().default(""),
    sheetRow: z.number().int().nonnegative().default(0),
    archived: z.boolean().default(false),
    date: dateValue,
    title: short.min(1),
    company: short.min(1),
    url: linkText.default(""),
    description: z.string().max(100000).default(""),
    stack: short.default(""),
    status: z.string().max(50000).default(""),
    progress: z.enum(careerProgress).default("Saved"),
    comment: text.default(""),
    excluded: z.boolean().default(false),
    processingStatus: z.enum(generationStatuses).default("Ready"),
    generationStatus: z.object({
      tailor: z.enum(generationStepStatuses),
      salary: z.enum(generationStepStatuses),
    }).optional(),
    lastRunAt: z.number().optional(),
    error: text.default(""),
    salaryText: text.default(""),
    salaryCurrency: z.string().default("USD"),
    salaryMin: z.number().nonnegative().default(0),
    salaryMax: z.number().nonnegative().default(0),
    salaryPeriod: z.enum(["Annual", "Hourly"]).default("Annual"),
    salarySource: z
      .enum(["Not set", "Job description", "AI estimate", "Manual"])
      .default("Not set"),
    salaryExplanation: text.default(""),
    resumeUrl: linkText.default(""),
    coverUrl: linkText.default(""),
    validity: z
      .enum(["Unchecked", "Valid", "Invalid", "Uncertain"])
      .default("Unchecked"),
    validityReason: short.default(""),
    checkedAt: z.number().optional(),
    updatedAt: z.number(),
    createdAt: z.number(),
  }),
);
export type CareerApplication = z.infer<typeof applicationSchema>;
export const salaryEstimateSchema = z
  .object({
    currency: z.string().optional(),
    min: z.number().positive(),
    max: z.number().positive(),
    period: z.enum(["Annual", "Hourly"]),
    source: z.enum(["Job description", "AI estimate"]),
    explanation: text,
  })
  .refine(
    (s) => s.max >= s.min,
    "Salary maximum must be at least the minimum.",
  );
export const templateDataValueSchema = z.union([
  z.string().max(100000),
  z.array(z.string().max(100000)).max(200),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
export const generatedSchema = z.object({
  data: z
    .record(
      z.string().refine(validTemplateKey, "Template keys must be camelCase."),
      templateDataValueSchema,
    )
    .optional(),
  status: z.enum(["Done", "Not Valid", "Failed"]).default("Done"),
  legacySections: z.record(z.array(text).max(50)).default({}),
  summary: z.string().max(10000).default(""),
  skills: z.array(short).max(200).default([]),
  experience: z
    .array(
      z.object({
        company: short,
        role: short,
        dates: short,
        experienceId: z.string().uuid().optional(),
        projectName: short.optional(),
        bullets: z.array(text).max(30),
      }),
    )
    .max(50)
    .default([]),
  education: z.array(short).max(30).default([]),
  coverLetter: z.string().max(30000).default(""),
  score: z.number().min(0).max(100).default(0),
  strengths: z.array(short).max(30).default([]),
  gaps: z.array(short).max(30).default([]),
  salary: salaryEstimateSchema.optional(),
});
export type GeneratedCareer = z.infer<typeof generatedSchema>;
export const documentSchema = z.object({
  sourceHash: z.string().optional(),
  atsAssessment:savedAtsAssessmentSchema.optional(),
  id: z.string().uuid(),
  profileId: z.string().uuid(),
  applicationId: z.string().uuid(),
  createdAt: z.number(),
  model: short,
  result: generatedSchema,
  resumeHtml: z.string().max(5_000_000),
  coverHtml: z.string().max(5_000_000),
  resumeDriveId: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  coverDriveId: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  resumePath: z.string().optional(),
  coverPath: z.string().optional(),
});
export type CareerDocument = z.infer<typeof documentSchema>;
export const templateSchema = z.object({
  id: z.string().uuid(),
  profileId: z.string().uuid(),
  name: short.min(1),
  kind: z.enum(["resume", "cover"]),
  html: z.string().min(1).max(2_000_000),
});
export type CareerTemplate = z.infer<typeof templateSchema>;
export interface CareerImportMatch {
  profileId: string;
  url: string;
  date: string;
  sheetTab: string;
  sheetRow: number;
}
export interface CareerConfig {
  dataWarnings?: Record<string, string[]>;
  readiness?: Record<string, import("./careerReadiness").CareerReadiness>;
  workspace?: import("./careerWorkspacePreferences").CareerWorkspacePreferences;
  generationConcurrency?: number;
  profileConcurrency?: number;
  lockSheetsDuringGeneration?: boolean;
  generationProtectionByProfile?: Record<string, boolean>;
  syncOnDateChange?: boolean;
  batchAutoWorkflowAfterCopy?: boolean;
  choices?: CareerChoices;
  serviceAccountEmail?: string;
  serviceAccountEmails?: string[];
  poeConfigured: boolean;
  model: string;
}
export interface NativeSheetSummary {
  titles: Record<string, string>;
  tabRevisions?: Record<string, string>;
  dateRevisions?: Record<string, string>;
  overview: string[][];
  applicationIds: string[];
  redCount: number;
  loadedAt: number;
  commonDiffers: boolean;
  currentCount?: number;
  archivedCount?: number;
  sourceSheetId?: string;
  revision?: string;
  archiveCutoff?: string;
  loading?: { tab: string; rows: number; total: number };
}
export interface SheetActionResult {
  profileId: string;
  message: string;
  error?: string;
}
export interface CareerSnapshot {
  sheet?: NativeSheetSummary;
  profiles: CareerProfile[];
  applications: CareerApplication[];
  documents: CareerDocument[];
  templates: CareerTemplate[];
  googleConnected: boolean;
  config: CareerConfig;
}
export interface CareerFormattingUpdate {
  id: string;
  excluded: boolean;
  updatedAt: number;
}
export interface CareerAPI {
  careerNotifications(profile: string): Promise<CareerNotificationSettings>;
  careerNotificationWebhook(profile: string, provider: NotificationProvider): Promise<string | null>;
  careerSaveNotifications(profile: string, rules: CareerNotifications, credentials: Partial<Record<NotificationProvider, string | null>>): Promise<CareerNotificationSettings>;
  careerTestNotification(profile: string, provider: NotificationProvider, message: string): Promise<void>;
  careerInterviewProfiles(): Promise<CareerProfile[]>;
  careerCallCalendar(): Promise<import("./careerCalls").CallCalendarData>;
  careerSaveCalendarBlock(value: import("./careerCalendarBlocks").CalendarBlock): Promise<void>;
  careerDeleteCalendarBlock(id: string): Promise<void>;
  careerSaveCall(value: import("./careerCalls").CareerCall, options?: import("./careerCalls").CallSaveOptions): Promise<void>;
  careerInterviewJobContext(profileId: string, applicationId: string): Promise<import("./careerCalls").InterviewJobContext>;
  careerDeleteCall(id: string): Promise<void>;
  careerDeleteCalls(ids: string[]): Promise<number>;
  careerDeleteCalendarProfile(id: string): Promise<number>;
  careerSaveCallReminderSettings(value: import("./careerCallReminders").CallReminderSettings): Promise<void>;
  careerSaveCallOutcomeRules(value: import("./careerCallOutcomes").CallOutcomeRules): Promise<void>;
  careerSaveInterviewSettings(value: { reminders: import("./careerCallReminders").CallReminderSettings; outcomeRules: import("./careerCallOutcomes").CallOutcomeRules }): Promise<void>;
  careerPreviewCallReminder(promptId?: string): Promise<void>;
  careerCallPrepPrompt(id: string): Promise<import("./careerCallReminders").CallReminderPayload>;
  careerSaveCalendarColor(profile: string, color: string): Promise<void>;
  careerSaveCalendarPreferences(value: import("./careerCalls").CallCalendarPreferences): Promise<void>;
  careerSaveWorkspacePreferences(
    value: Partial<
      import("./careerWorkspacePreferences").CareerWorkspacePreferences
    >,
  ): Promise<import("./careerWorkspacePreferences").CareerWorkspacePreferences>;
  careerRefreshFormatting(
    profile: string,
    copiedJobs: string[],
  ): Promise<CareerFormattingUpdate[]>;
  careerSyncSharedLists(profile: string): Promise<void>;
  careerReadJobPreferences(
    profile?: string,
  ): Promise<import("./careerJobPreferences").CareerJobPreferences>;
  careerSaveJobPreferences(
    profile: string | undefined,
    value: Partial<import("./careerJobPreferences").CareerJobPreferences>,
  ): Promise<import("./careerJobPreferences").CareerJobPreferences>;
  careerOpenSheetTemplate(): Promise<void>;
  careerUrlCleanerRules(): Promise<
    import("./careerUrlCleaner").UrlCleanerRules
  >;
  careerSaveUrlCleanerRules(
    rules: import("./careerUrlCleaner").UrlCleanerRules,
  ): Promise<void>;
  careerCleanUrls(
    profiles: string[],
    applications: string[],
  ): Promise<SheetActionResult[]>;
  careerSaveDateSyncPreference(enabled: boolean): Promise<boolean>;
  careerGeneratePassword(): Promise<string>;
  careerReadClipboard(): Promise<{ text: string; html: string }>;
  careerSnapshot(
    profile?: string,
    options?: { includeApplications?: boolean },
  ): Promise<CareerSnapshot>;
  careerReadOverview(profile: string): Promise<string[][]>;
  careerSaveChoices(choices: CareerChoices): Promise<CareerChoices>;
  careerRefreshTab(
    profile: string,
    tab: "Overview" | "Blacklist" | "Info" | "Links",
  ): Promise<number | NativeSheetSummary>;
  careerSyncDate(
    profile: string,
    date: string,
    options?: { ifChanged?: boolean },
  ): Promise<number>;
  careerSyncGenerationStatus(profiles: string[], date: string): Promise<SheetActionResult[]>;
  careerSearchJobs(
    profile: string,
    query: string,
    offset?: number,
  ): Promise<{
    applications: CareerApplication[];
    hasMore: boolean;
    nextOffset: number;
  }>;
  careerReadPrivate(profile: string): Promise<PrivateProfile>;
  careerBidProofFolder(profile:string):Promise<string|null>;
  careerBidProofSave(profile:string,template:string):Promise<void>;
  careerBidProofInventory(profile:string,date:string):Promise<BidProofInventory>;
  careerBidProofReport(profile:string,date:string,model:string,reference:string):Promise<string|null>;
  careerGeneratedDocuments(profile:string, applications?:string[]): Promise<GeneratedDocumentSummary[]>;
  careerGeneratedPreview(profile:string,document:string): Promise<GeneratedDocumentPreview>;
  careerAtsAssessment(profile:string,document:string,evaluate?:boolean):Promise<AtsAssessment|null>;
  careerProfileDocuments(profile: string): Promise<ProfileDocument[]>;
  careerImportProfileDocuments(profile: string): Promise<ProfileDocument[]>;
  careerDownloadProfileDocument(profile: string, document: string): Promise<string | null>;
  careerReadProfileDocument(
    profile: string,
    document: string,
  ): Promise<{ kind: "html" | "pdf"; content: string; notice?: string }>;
  careerRenameProfileDocument(
    profile: string,
    document: string,
    name: string,
  ): Promise<ProfileDocument[]>;
  careerRemoveProfileDocument(
    profile: string,
    document: string,
  ): Promise<ProfileDocument[]>;
  careerImportLinkedin(profile: string): Promise<CareerProfile | null>;
  careerSaveProfileStatus(profile: string, status: CareerProfile["status"]): Promise<CareerProfile>;
  careerSaveProfile(
    profile: CareerProfile,
    privateData?: PrivateProfile,
  ): Promise<CareerProfile>;
  careerSaveProfileGenerationSettings(profile: string, settings: z.infer<typeof profileGenerationSettingsSchema>): Promise<CareerProfile>;
  careerDeleteProfile(profile: string): Promise<boolean>;
  careerConfig(value: {
    model: string;
    generationConcurrency?: number;
    profileConcurrency?: number;
    poeKey?: string;
    removePoe?: boolean;
  }): Promise<CareerConfig>;
  careerSaveGenerationLock(enabled: boolean, profileIds?: string[]): Promise<boolean>;
  careerTestPoe(): Promise<string[]>;
  careerAssignServiceAccount(profile:string,email:string):Promise<void>;
  careerServiceAccount(action: "import" | "remove" | "activate", email?: string): Promise<{ email: string }>;
  careerSheet(
    profile: string,
    action: "pull" | "open",
  ): Promise<{ message: string }>;
  careerRefreshSheets(
    profiles: string[],
    fresh?: boolean,
  ): Promise<SheetActionResult[]>;
  careerWriteCommonBlacklist(
    profiles: string[],
    companies: string[],
    temporary?: string[],
  ): Promise<SheetActionResult[]>;
  careerReadInfo(profile: string): Promise<string[][]>;
  careerWriteInfo(
    profile: string,
    rows: string[][],
    expected: string[][],
  ): Promise<void>;
  careerReadBlacklist(profile: string): Promise<string[][]>;
  careerWriteBlacklist(
    profile: string,
    rows: string[][],
    expected: string[][],
  ): Promise<void>;
  careerRemoveRed(
    profiles: string[],
    applications?: string[],
  ): Promise<SheetActionResult[]>;
  careerBatchSnapshot(
    includeApplications?: boolean,
    scope?: CareerJobScope,
  ): Promise<CareerBatchSnapshot>;
  careerBatchImport(
    profiles: string[],
    text: string,
    html?: string,
    date?: string,
  ): Promise<{
    imported: number;
    skipped: number;
    duplicates?: CareerImportMatch[];
    applications: string[];
    errors?: { profileId: string; message: string }[];
  }>;
  careerBatchStart(
    action: "prepare" | "salary" | "tailor" | "contents" | "sync" | "workflow" | "retry",
    profiles: string[],
    applications?: string[],
    scope?: {
      date?: string;
      allForDate?: boolean;
      aggressive?: boolean;
      onlyMissingOrFailed?: boolean;
      removeNotValid?: boolean;
      fillDocumentContents?: boolean;
      evaluateAts?: boolean;
    },
  ): Promise<void>;
  careerSortByStack(
    profiles: string[],
    date: string,
    direction?: "asc" | "desc",
  ): Promise<void>;
  careerRemoveNotValid(
    profiles: string[],
    applications?: string[],
  ): Promise<SheetActionResult[]>;
  careerSaveCopyWorkflowPreference(
    profile: string | undefined,
    enabled: boolean,
  ): Promise<void>;
  careerBatchCancel(): Promise<void>;
  careerBatchRemove(
    profiles: string[],
    applications?: string[],
    flaggedOnly?: boolean,
  ): Promise<number>;
  careerReadApplication(
    profile: string,
    application: string,
  ): Promise<CareerApplication>;
  careerSaveApplication(
    application: CareerApplication,
    choice?: "stack" | "status",
    expected?: CareerApplication,
  ): Promise<CareerApplication>;
  careerCopyRows(
    profile: string,
    options?: { date?: string; ids?: string[]; headers?: boolean },
  ): Promise<void>;
  careerImportHtml(
    profile: string,
    kind: "resume" | "cover",
    dropped?: { name: string; html: string },
  ): Promise<CareerTemplate | null>;
  careerDeleteTemplate(profile: string, id: string): Promise<void>;
  careerChooseOutputFolder(): Promise<string | null>;
  careerClearGenerated(
    profiles: string[],
    applications: string[],
    kind: "salary" | "documents" | "all",
  ): Promise<void>;
  careerOpenUrl(url: string): Promise<void>;
}
export interface CareerBatchTask {
  awaitingResultSync?: boolean;
  fillDocumentContents?: boolean;
  evaluateAts?: boolean;
  aggressive?: boolean;
  onlyMissingOrFailed?: boolean;
  removeNotValid?: boolean;
  retryCycle?: number;
  retryableFailure?: boolean;
  retryAfterMs?: number;
  reuseGenerated?: boolean;
  workflowScope?: { date?: string; applicationIds?: string[] };
  attempt?: number;
  stage?: string;
  id: string;
  profileId: string;
  applicationId: string;
  action: "prepare" | "salary" | "tailor" | "contents" | "sync" | "workflow" | "ats";
  state: "Queued" | "Running" | "Done" | "Error" | "Cancelled" | "Not Valid";
  error: string;
}
export type CareerJobScope = { profileIds: string[]; date?: string };
export type CareerRuleJob = Pick<CareerApplication, "id" | "profileId" | "title" | "company" | "url" | "stack" | "excluded" | "createdAt">;
export interface CareerBatchSnapshot {
  otherDateJobs?: CareerRuleJob[];
  stopReason?: string;
  rateLimitWarning?: string;
  rateLimitWarningId?: number;
  updatedApplications?: CareerApplication[];
  sheets?: Record<string, NativeSheetSummary>;
  profiles: CareerProfile[];
  applications: CareerApplication[];
  tasks: CareerBatchTask[];
  running: boolean;
}

export function blankProfile(): CareerProfile {
  return profileSchema.parse({
    id: crypto.randomUUID(),
    label: "New profile",
    name: "New profile",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
}
export function blankApplication(profileId: string): CareerApplication {
  return applicationSchema.parse({
    id: crypto.randomUUID(),
    profileId,
    date: new Date().toLocaleDateString("en-CA"),
    title: "",
    company: "",
    url: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
}
