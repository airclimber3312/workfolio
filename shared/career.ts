import { z } from "zod";

const text = z.string().max(10000),
  short = z.string().trim().max(500),
  url = z.union([
    z.literal(""),
    z
      .string()
      .url()
      .max(3000)
      .refine((v) => new URL(v).protocol === "https:", "Use an HTTPS URL."),
  ]);
const documentUrl = z.union([
  url,
  z
    .string()
    .max(32768)
    .refine((v) => {
      try {
        return new URL(v).protocol === "file:";
      } catch {
        return false;
      }
    }, "Use an HTTPS or generated file URL."),
]);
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
export const profileSchema = z.object({
  driveFolderId:z.string().regex(/^[A-Za-z0-9_-]*$/).max(300).default(''),
  generationModel: short.default(""),
  salaryModel: short.default(""),
  useScriptBidMath: z.boolean().default(true),
  bidRounding: z.number().min(1).max(100000).default(10000),
  bidUpperAdd: z.number().min(0).max(500000).default(10000),
  bidNormalSubtract: z.number().min(0).max(500000).default(20000),
  bidWideSubtract: z.number().min(0).max(500000).default(30000),
  tailoringPrompt: z.string().max(100000).default(""),
  salaryPrompt: z.string().max(100000).default(""),
  tailoringPromptName: short.default(""),
  salaryPromptName: short.default(""),
  id: z.string().uuid(),
  name: short.min(1),
  preferredName: short.default(""),
  status: z.enum(profileStates).default("Preparing"),
  email: short.default(""),
  phone: short.default(""),
  linkedin: url.default(""),
  github: url.default(""),
  sex: z.enum(["Male", "Female", "Other", "Prefer not to say"]).default("Male"),
  ethnicity: z
    .enum([
      "Asian",
      "Black or African American",
      "Hispanic or Latino",
      "White",
      "Native American",
      "Pacific Islander",
      "Two or more races",
      "Other",
      "Prefer not to say",
    ])
    .default("Asian"),
  country: short.default("US"),
  street: short.default(""),
  city: short.default(""),
  state: short.default(""),
  postalCode: short.default(""),
  timezone: short.default("America/Los_Angeles"),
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
  linkedinHtml: z.string().max(5_000_000).default(""),
  linkedinText: z.string().max(100000).default(""),
  salaryMin: z.number().nonnegative().default(0),
  salaryMax: z.number().nonnegative().default(0),
  hoursPerYear: z.number().min(1).max(10000).default(2080),
  salaryAdjustmentPercent: z.number().min(-90).max(500).default(0),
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
  documentDirectory: z.string().max(32768).default(""),
  autoUploadDocuments: z.boolean().default(false),
  defaultResumeTemplate: z
    .union([z.literal(""), z.string().uuid()])
    .default(""),
  defaultCoverTemplate: z.union([z.literal(""), z.string().uuid()]).default(""),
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
  workbookMode: z.enum(["Local file", "Google API"]).default("Local file"),
  workbookPath: z.string().max(32768).default(""),
  templateWorkbookPath: z.string().max(32768).default(""),
  workbookApproved: z.boolean().default(false),
  sheetId: z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .max(200)
    .default(""),
  templateSheetId: z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .max(200)
    .default(""),
  autoSync: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
  lastSynced: z.number().optional(),
  syncError: short.default(""),
});
export type CareerProfile = z.infer<typeof profileSchema>;
export const privateSchema = z.object({
  ssn: short.default("").transform((v) => v.replace(/\D/g, "").slice(-4)),
  dlNumber: short.default(""),
  dlCountry: short.default("US"),
  dlState: short.default(""),
  dob: short.default(""),
  emailPassword: short.default(""),
  applicationPassword: short.default(""),
  mvr: text.default(""),
});
export type PrivateProfile = z.infer<typeof privateSchema>;
export const applicationSchema = z.preprocess(
  (raw: any) =>
    raw && typeof raw === "object"
      ? {
          ...raw,
          progress:
            raw.progress ||
            (careerProgress.includes(raw.status) ? raw.status : "Saved"),
        }
      : raw,
  z.object({
    id: z.string().uuid(),
    profileId: z.string().uuid(),
    date: dateValue,
    title: short.min(1),
    company: short.min(1),
    url: url,
    description: z.string().max(100000).default(""),
    stack: short.default(""),
    status: z
      .enum(applicationStates)
      .default("Not Applied")
      .transform((v) =>
        applyStatuses.includes(v as any)
          ? (v as (typeof applyStatuses)[number])
          : ("Not Applied" as const),
      ),
    progress: z.enum(careerProgress).default("Saved"),
    comment: text.default(""),
    excluded: z.boolean().default(false),
    processingStatus: z
      .enum(["Pending", "Processing", "DONE", "Error"])
      .default("Pending"),
    lastRunAt: z.number().optional(),
    error: text.default(""),
    salaryMin: z.number().nonnegative().default(0),
    salaryMax: z.number().nonnegative().default(0),
    salaryPeriod: z.enum(["Annual", "Hourly"]).default("Annual"),
    salarySource: z
      .enum(["Not set", "Job description", "AI estimate", "Manual"])
      .default("Not set"),
    salaryExplanation: short.default(""),
    resumeUrl: documentUrl.default(""),
    coverUrl: documentUrl.default(""),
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
    min: z.number().positive(),
    max: z.number().positive(),
    period: z.enum(["Annual", "Hourly"]),
    source: z.enum(["Job description", "AI estimate"]),
    explanation: short,
  })
  .refine(
    (s) => s.max >= s.min,
    "Salary maximum must be at least the minimum.",
  );
export const generatedSchema = z.object({
  summary: z.string().min(1).max(10000),
  skills: z.array(short).max(200),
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
    .max(50),
  education: z.array(short).max(30),
  coverLetter: z.string().min(1).max(30000),
  score: z.number().min(0).max(100),
  strengths: z.array(short).max(30),
  gaps: z.array(short).max(30),
  salary: salaryEstimateSchema.optional(),
});
export type GeneratedCareer = z.infer<typeof generatedSchema>;
export const documentSchema = z.object({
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
export interface CareerConfig {
  serviceAccountEmail?:string;
  poeConfigured: boolean;
  model: string;
  googleClientId: string;
  googleSecretConfigured: boolean;
}
export interface CareerSnapshot {
  profiles: CareerProfile[];
  applications: CareerApplication[];
  documents: CareerDocument[];
  templates: CareerTemplate[];
  googleConnected: boolean;
  config: CareerConfig;
}
export interface CareerAPI {
  careerTemplatePreset(
    profile: string,
    kind: "resume" | "cover",
    preset: string,
  ): Promise<void>;
  careerBatchSnapshot(): Promise<CareerBatchSnapshot>;
  careerBatchImport(
    profiles: string[],
    text: string,
    html?: string,
  ): Promise<{ imported: number; skipped: number; applications: string[] }>;
  careerBatchStart(
    action: "prepare" | "salary" | "tailor" | "sync" | "workflow",
    profiles: string[],
    applications?: string[],
  ): Promise<void>;
  careerBatchCancel(): Promise<void>;
  careerBatchRemove(
    profiles: string[],
    applications?: string[],
    flaggedOnly?: boolean,
  ): Promise<number>;
  careerPromptImport(
    profile: string,
    kind: "tailoring" | "salary",
  ): Promise<boolean>;
  careerSnapshot(profileId?: string): Promise<CareerSnapshot>;
  careerSaveProfile(
    profile: CareerProfile,
    privateData?: PrivateProfile,
    globalBlacklist?: string[],
  ): Promise<CareerProfile>;
  careerPrivate(profileId: string): Promise<PrivateProfile>;
  careerDeleteProfile(profileId: string): Promise<boolean>;
  careerPassword(): Promise<string>;
  careerSaveApplication(
    application: CareerApplication,
    manuallyReviewed?: boolean,
  ): Promise<CareerApplication>;
  careerDeleteApplications(profileId: string, ids: string[]): Promise<void>;
  careerValidate(
    profileId: string,
    ids: string[],
  ): Promise<CareerApplication[]>;
  careerGenerate(
    profileId: string,
    applicationId: string,
    resumeTemplateId?: string,
    coverTemplateId?: string,
  ): Promise<{ document: CareerDocument; syncError?: string }>;
  careerExport(
    documentId: string,
    kind: "resume" | "cover",
    format: "html" | "pdf" | "json",
  ): Promise<string | null>;
  careerUploadDocuments(
    documentId: string,
  ): Promise<{ resumeUrl: string; coverUrl: string; syncError?: string }>;
  careerImportHtml(
    profileId: string,
    kind: "linkedin" | "resume" | "cover",
  ): Promise<CareerTemplate | CareerProfile | null>;
  careerDeleteTemplate(profileId: string, id: string): Promise<void>;
  careerConfig(value: {
    model: string;
    poeKey?: string;
    googleClientId: string;
    googleClientSecret?: string;
    removePoe?: boolean;
  }): Promise<CareerConfig>;
  careerTestPoe(): Promise<string[]>;
  careerServiceAccount(action:'import'|'remove'):Promise<{email:string}>;
  careerSheet(
    profileId: string,
    action: "connect" | "disconnect" | "create" | "pull" | "push" | "open",
  ): Promise<{ message: string }>;
  careerWorkbook(
    profileId: string,
    action:
      | "choose"
      | "create"
      | "pull"
      | "push"
      | "open"
      | "template"
      | "unlink"
      | "clearTemplate",
  ): Promise<{ message: string } | null>;
  careerImportRows(
    profileId: string,
    tsv: string,
    html?: string,
  ): Promise<number>;
  careerCopyRows(
    profileId: string,
    options?: { date?: string; ids?: string[]; headers?: boolean },
  ): Promise<void>;
  careerSelectDocumentDirectory(profileId: string): Promise<string | null>;
  careerSampleTemplate(kind: "resume" | "cover"): Promise<string | null>;
  careerViewLinkedin(profileId: string): Promise<void>;
  careerOpenUrl(url: string): Promise<void>;
}
export interface CareerBatchTask {
  id: string;
  profileId: string;
  applicationId: string;
  action: "prepare" | "salary" | "tailor" | "sync" | "workflow";
  state: "Queued" | "Running" | "Done" | "Error" | "Cancelled";
  error: string;
}
export interface CareerBatchSnapshot {
  profiles: CareerProfile[];
  applications: CareerApplication[];
  tasks: CareerBatchTask[];
  running: boolean;
}

export function blankProfile(): CareerProfile {
  return profileSchema.parse({
    id: crypto.randomUUID(),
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
