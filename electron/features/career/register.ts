import { presetHtml, templatePresets } from "./templatePresets";
import {serviceCredentials} from './serviceAccount';
import {
  dialog,
  clipboard,
  shell,
  BrowserWindow,
  ClipboardItem,
} from "electron";
import { pathToFileURL, fileURLToPath } from "node:url";
import { normalizeTemplate } from "./templateImport";
import { sampleResumeHtml, sampleCoverHtml } from "./sampleTemplates";
import { excludedClipboardLinks } from "./clipboard";
import {
  profileToday,
  visibleLogHeaders,
} from "../../../shared/careerWorkbook";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  profileSchema,
  privateSchema,
  applicationSchema,
} from "../../../shared/career";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import { CareerRepository, strongPassword } from "./repository";
import { CareerGoogle } from "./google";
import {
  CareerSheets,
  parseTsv,
  importLogRows,
  serializeTsv,
  logHeaders,
  applicationRow,
} from "./sheets";
import { CareerWorkbook } from "./workbook";
import { generateCareer, generateSalary, poeModels } from "./poe";
import { registerCareerBatch } from "./batch";
import { jobRuleReasons } from "../../../shared/careerRules";
import { blockedReason, validateApplication } from "./jobs";
import {
  renderDocument,
  printDocument,
  extractLinkedinText,
  sanitizeDocument,
  secureHtml,
} from "./documents";

type Handle = (channel: string, callback: (...args: any[]) => unknown) => void;
const uuid = z.string().uuid(),
  ids = z.array(uuid).min(1).max(500);
export function registerCareer(
  handle: Handle,
  db: WorkspaceDatabase,
  window: () => BrowserWindow,
) {
  const repo = new CareerRepository(db),
    google = new CareerGoogle(repo),
    sheets = new CareerSheets(repo, google),
    workbooks = new CareerWorkbook(repo),
    busy = new Set<string>();
  const hasWorkbook = (p: ReturnType<CareerRepository["profile"]>) =>
    p.workbookMode === "Local file" ? !!p.workbookPath : !!p.sheetId;
  const sync = (id: string) =>
    repo.profile(id).workbookMode === "Local file"
      ? workbooks.push(id)
      : sheets.push(id);
  const config = () => ({
    ...repo.config(),
    serviceAccountEmail:repo.hasSecret('google-service-account')?JSON.parse(repo.secret('google-service-account')).client_email:'',
    poeConfigured: repo.hasSecret("poe"),
    googleSecretConfigured: repo.hasSecret("google-client-secret"),
  });
  const unlocked = (id: string) => {
    if (busy.has(id))
      throw new Error(
        "Wait for this profile’s generation or synchronization to finish.",
      );
  };
  async function locked<T>(id: string, action: () => Promise<T>) {
    unlocked(id);
    busy.add(id);
    try {
      return await action();
    } finally {
      busy.delete(id);
    }
  }
  handle("career:snapshot", (value) => {
    const requested = value === undefined ? undefined : uuid.parse(value),
      profiles = repo.profiles(),
      id = profiles.some((p) => p.id === requested) ? requested : undefined;
    return {
      profiles,
      applications: id ? repo.applications(id) : [],
      documents: id ? repo.documents(id) : [],
      templates: id ? repo.templates(id) : [],
      googleConnected: id ? google.connected(id) : false,
      config: config(),
    };
  });
  handle("career:profile:save", (value, privateData, globalBlacklist) => {
    const p = profileSchema.parse(value);
    unlocked(p.id);
    const old = repo.profiles().find((x) => x.id === p.id);
    if (
      p.workbookPath !== (old?.workbookPath || "") ||
      p.templateWorkbookPath !== (old?.templateWorkbookPath || "") ||
      p.workbookApproved !== (old?.workbookApproved || false) ||
      p.documentDirectory !== (old?.documentDirectory || "")
    )
      throw new Error("Choose workbook paths using the file picker.");
    return repo.db.transaction(() => {
      if (globalBlacklist !== undefined)
        repo.setGlobalBlacklist(
          z
            .array(z.string().trim().min(1).max(500))
            .max(5000)
            .parse(globalBlacklist),
        );
      return repo.saveProfile(
        p,
        privateData === undefined
          ? undefined
          : privateSchema.parse(privateData),
      );
    });
  });
  handle("career:private", (value) => repo.privateProfile(uuid.parse(value)));
  handle("career:password", () => strongPassword());
  handle("career:profile:delete", async (value) => {
    const id = uuid.parse(value);
    unlocked(id);
    const p = repo.profile(id);
    const answer = await dialog.showMessageBox(window(), {
      type: "warning",
      buttons: ["Cancel", "Delete profile"],
      defaultId: 0,
      cancelId: 0,
      message: "Delete " + p.name + "?",
      detail:
        "This deletes its local identity details, jobs, generated documents and templates. Google spreadsheets and exported files are kept.",
    });
    if (answer.response !== 1) return false;
    await locked(id, async () => {
      await google.disconnect(id);
      repo.deleteProfile(id);
    });
    return true;
  });
  handle("career:application:save", (value, reviewed) => {
    const a = applicationSchema.parse(value);
    unlocked(a.profileId);
    const old = repo.applications(a.profileId).find((x) => x.id === a.id);
    const changed =
      old &&
      (old.url !== a.url ||
        old.description !== a.description ||
        old.stack !== a.stack ||
        old.company !== a.company);
    const manual = z.boolean().optional().parse(reviewed);
    return repo.saveApplication(
      manual
        ? { ...a, validityReason: "Manually reviewed.", checkedAt: Date.now() }
        : changed
          ? {
              ...a,
              validity: "Unchecked",
              validityReason: "",
              checkedAt: undefined,
            }
          : a,
    );
  });
  handle("career:applications:delete", (profile, values) => {
    const id = uuid.parse(profile);
    unlocked(id);
    repo.deleteApplications(id, ids.parse(values));
  });
  handle("career:validate", async (profile, values) => {
    const id = uuid.parse(profile),
      selected = ids.parse(values);
    return locked(id, async () => {
      const result = [];
      for (const key of selected) {
        const a = await validateApplication(
          repo.profile(id),
          repo.application(id, key),
        );
        result.push(repo.saveApplication(a));
      }
      return result;
    });
  });
  const generate = async (
    profile: string,
    application: string,
    resumeId?: string,
    coverId?: string,
  ) => {
    const id = uuid.parse(profile),
      appId = uuid.parse(application),
      resume = resumeId ? uuid.parse(resumeId) : undefined,
      cover = coverId ? uuid.parse(coverId) : undefined;
    return locked(id, async () => {
      const p = repo.profile(id),
        a = repo.application(id, appId),
        reason =
          jobRuleReasons(p, repo.applications(id)).get(a.id)?.join("; ") ||
          blockedReason(p, a);
      if (reason) throw new Error(reason);
      if (a.validity !== "Valid")
        throw new Error(
          "Check this job link first or explicitly mark it Valid after reviewing the posting.",
        );
      if (!a.description.trim())
        throw new Error("Add the job description before generating.");
      if (!p.experience.trim() && !p.employment.length)
        throw new Error(
          "Add verified work experience to this profile before generating.",
        );
      const templates = repo.templates(id),
        find = (key: string | undefined, kind: "resume" | "cover") => {
          if (!key) return;
          const t = templates.find((t) => t.id === key && t.kind === kind);
          if (!t) throw new Error("Template not found in this profile.");
          return t.html;
        };
      const resumeHtml = find(
          resume || p.defaultResumeTemplate || undefined,
          "resume",
        ),
        coverHtml = find(cover || p.defaultCoverTemplate || undefined, "cover"),
        model = p.generationModel || repo.config().model;
      repo.saveApplication({
        ...a,
        processingStatus: "Processing",
        lastRunAt: Date.now(),
        error: "",
      });
      let result;
      try {
        result = await generateCareer(repo.secret("poe"), model, p, a);
      } catch (error) {
        repo.saveApplication({
          ...repo.application(id, appId),
          processingStatus: "Error",
          error: (error as Error).message,
          lastRunAt: Date.now(),
        });
        throw error;
      }
      const document = repo.db.transaction(() => {
        const d = repo.saveDocument({
          id: randomUUID(),
          profileId: id,
          applicationId: appId,
          createdAt: Date.now(),
          model,
          result,
          resumeHtml: renderDocument(p, a, result, "resume", resumeHtml),
          coverHtml: renderDocument(p, a, result, "cover", coverHtml),
        });
        const salary =
          result.salary && a.salarySource !== "Manual"
            ? {
                salaryMin: result.salary.min,
                salaryMax: result.salary.max,
                salaryPeriod: result.salary.period,
                salarySource: result.salary.source,
                salaryExplanation: result.salary.explanation,
              }
            : {};
        repo.saveApplication({
          ...a,
          ...salary,
          progress:
            a.progress === "Saved" || a.progress === "Preparing"
              ? "Ready"
              : a.progress,
          processingStatus: "DONE",
          lastRunAt: Date.now(),
          error: "",
        });
        return d;
      });
      let syncError: string | undefined;
      try {
        await saveGeneratedFiles(document.id);
      } catch (error) {
        syncError = "File export failed: " + (error as Error).message;
      }
      if (p.autoUploadDocuments) {
        try {
          await uploadDocumentFiles(document.id, false);
        } catch (error) {
          syncError = [
            syncError,
            "Drive upload failed: " + (error as Error).message,
          ]
            .filter(Boolean)
            .join(" ");
        }
      }
      if (p.autoSync && hasWorkbook(p)) {
        try {
          await sync(id);
        } catch (error) {
          syncError = (error as Error).message;
          repo.saveProfile({ ...repo.profile(id), syncError });
        }
      }
      return { document: repo.document(document.id), syncError };
    });
  };
  handle("career:generate", generate);
  async function saveGeneratedFiles(id: string) {
    const d = repo.document(id),
      p = repo.profile(d.profileId),
      a = repo.application(p.id, d.applicationId),
      root =
        p.documentDirectory ||
        (p.workbookPath && p.workbookApproved
          ? path.join(path.dirname(p.workbookPath), "Workfolio documents")
          : path.join(db.root, "career-documents")),
      folder = path.join(root, p.id, d.id);
    await fs.promises.mkdir(folder, { recursive: true });
    const name = (p.preferredName || p.name)
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .slice(0, 80);
    const resumePath = path.join(folder, name + "-resume.pdf"),
      coverPath = path.join(folder, name + "-cover-letter.pdf");
    for (const [html, pdf] of [
      [d.resumeHtml, resumePath],
      [d.coverHtml, coverPath],
    ]) {
      await fs.promises.writeFile(pdf, await printDocument(html));
      await fs.promises.writeFile(
        pdf.replace(/\.pdf$/, ".html"),
        secureHtml(html),
      );
    }
    repo.documentPaths(id, resumePath, coverPath);
    repo.saveApplication({
      ...a,
      resumeUrl: pathToFileURL(resumePath).href,
      coverUrl: pathToFileURL(coverPath).href,
    });
  }
  async function uploadDocumentFiles(value: string, syncAfter = true) {
    const d = repo.document(uuid.parse(value));
    const p = repo.profile(d.profileId),
      a = repo.application(d.profileId, d.applicationId);
    await google.token(p.id);
    const urls: { resumeUrl: string; coverUrl: string } = {
      resumeUrl: a.resumeUrl,
      coverUrl: a.coverUrl,
    };
    for (const kind of ["resume", "cover"] as const) {
      const bytes = await printDocument(
          kind === "resume" ? d.resumeHtml : d.coverHtml,
        ),
        file = await google.uploadPdf(
          p.id,
          [p.preferredName || p.name, a.company, kind].join("-") + ".pdf",
          bytes,
          kind === "resume" ? d.resumeDriveId : d.coverDriveId,
        );
      repo.documentDriveId(d.id, kind, file.id);
      urls[kind === "resume" ? "resumeUrl" : "coverUrl"] = file.url;
      repo.saveApplication({ ...repo.application(p.id, a.id), ...urls });
    }
    let syncError: string | undefined;
    if (syncAfter && p.autoSync && hasWorkbook(p)) {
      try {
        await sync(p.id);
      } catch (error) {
        syncError = (error as Error).message;
        repo.saveProfile({ ...repo.profile(p.id), syncError });
      }
    }
    return { ...urls, syncError };
  }
  handle("career:drive:upload", async (value) => {
    const d = repo.document(uuid.parse(value));
    return locked(d.profileId, () => uploadDocumentFiles(d.id));
  });
  handle("career:documents:directory", async (value) => {
    const id = uuid.parse(value);
    unlocked(id);
    const chosen = await dialog.showOpenDialog(window(), {
      title: "Choose generated document folder",
      properties: ["openDirectory", "createDirectory"],
    });
    if (chosen.canceled) return null;
    repo.saveProfile({
      ...repo.profile(id),
      documentDirectory: chosen.filePaths[0],
    });
    return chosen.filePaths[0];
  });
  handle("career:template:sample", async (value) => {
    const kind = z.enum(["resume", "cover"]).parse(value),
      chosen = await dialog.showSaveDialog(window(), {
        defaultPath:
          kind === "resume"
            ? "resume-template.html"
            : "cover-letter-template.html",
        filters: [{ name: "HTML template", extensions: ["html"] }],
      });
    if (chosen.canceled || !chosen.filePath) return null;
    await fs.promises.writeFile(
      chosen.filePath,
      kind === "resume" ? sampleResumeHtml : sampleCoverHtml,
      "utf8",
    );
    return chosen.filePath;
  });
  handle("career:linkedin:view", (value) => {
    const p = repo.profile(uuid.parse(value));
    if (!p.linkedinHtml)
      throw new Error("Import a saved LinkedIn HTML file first.");
    const viewer = new BrowserWindow({
      title: (p.preferredName || p.name) + " · LinkedIn snapshot",
      width: 1100,
      height: 850,
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        javascript: false,
        partition: "linkedin-" + randomUUID(),
      },
    });
    viewer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    viewer.webContents.on("will-navigate", (e) => e.preventDefault());
    viewer.webContents.session.webRequest.onBeforeRequest((details, cb) =>
      cb({ cancel: !details.url.startsWith("data:text/html") }),
    );
    void viewer.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(secureHtml(p.linkedinHtml)),
    );
  });
  handle("career:export", async (value, documentKind, fileFormat) => {
    const d = repo.document(uuid.parse(value)),
      kind = z.enum(["resume", "cover"]).parse(documentKind),
      format = z.enum(["html", "pdf", "json"]).parse(fileFormat),
      a = repo.application(d.profileId, d.applicationId),
      p = repo.profile(d.profileId);
    const filename = [p.preferredName || p.name, a.company, kind]
      .join("-")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
    const selected = await dialog.showSaveDialog(window(), {
      defaultPath: filename + "." + format,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    if (selected.canceled || !selected.filePath) return null;
    const html = secureHtml(kind === "resume" ? d.resumeHtml : d.coverHtml),
      bytes =
        format === "pdf"
          ? await printDocument(html)
          : format === "json"
            ? JSON.stringify(d.result, null, 2)
            : html;
    await fs.promises.writeFile(selected.filePath, bytes);
    return selected.filePath;
  });
  handle("career:html", async (value, documentKind) => {
    const id = uuid.parse(value),
      kind = z.enum(["linkedin", "resume", "cover"]).parse(documentKind);
    unlocked(id);
    repo.profile(id);
    const selected = await dialog.showOpenDialog(window(), {
      properties: ["openFile"],
      filters: [{ name: "HTML document", extensions: ["html", "htm"] }],
    });
    if (selected.canceled) return null;
    const file = selected.filePaths[0];
    if (fs.statSync(file).size > 2_000_000)
      throw new Error("Choose an HTML file smaller than 2 MB.");
    const raw = fs.readFileSync(file, "utf8");
    const html = sanitizeDocument(
      kind === "linkedin" ? raw : normalizeTemplate(raw, kind),
    );
    unlocked(id);
    if (kind === "linkedin") {
      const text = await extractLinkedinText(html);
      return repo.saveProfile({
        ...repo.profile(id),
        linkedinHtml: html,
        linkedinText: text,
      });
    }
    if (
      !/\{\{(content|resume|coverLetter|coverLetterBody|experience)\}\}/.test(
        html,
      )
    )
      throw new Error(
        "Add {{content}}, {{resume}} or {{coverLetter}} to the HTML template where generated content belongs.",
      );
    return repo.saveTemplate({
      id: randomUUID(),
      profileId: id,
      name: path.basename(file),
      kind,
      html,
    });
  });
  handle("career:template:preset", (profile, kind, value) => {
    const id = uuid.parse(profile),
      type = z.enum(["resume", "cover"]).parse(kind),
      preset = z.string().parse(value);
    unlocked(id);
    repo.profile(id);
    const html = presetHtml(type, preset);
    repo.saveTemplate({
      id: randomUUID(),
      profileId: id,
      name: templatePresets[preset].name + " " + type,
      kind: type,
      html,
    });
  });
  handle("career:template:delete", (profile, value) => {
    const id = uuid.parse(profile);
    unlocked(id);
    const key = uuid.parse(value),
      p = repo.profile(id);
    repo.deleteTemplate(id, key);
    repo.saveProfile({
      ...p,
      defaultResumeTemplate:
        p.defaultResumeTemplate === key ? "" : p.defaultResumeTemplate,
      defaultCoverTemplate:
        p.defaultCoverTemplate === key ? "" : p.defaultCoverTemplate,
    });
  });
  handle("career:workbook", async (profile, value) => {
    const id = uuid.parse(profile),
      action = z
        .enum([
          "choose",
          "create",
          "pull",
          "push",
          "open",
          "template",
          "unlink",
          "clearTemplate",
        ])
        .parse(value);
    return locked(id, async () => {
      try {
        const p = repo.profile(id);
        if (action === "choose" || action === "template") {
          const chosen = await dialog.showOpenDialog(window(), {
            title:
              action === "template"
                ? "Select an XLSX template"
                : "Select an XLSX workbook in Google Drive or a local folder",
            properties: ["openFile"],
            filters: [{ name: "Excel workbook", extensions: ["xlsx"] }],
          });
          if (chosen.canceled) return null;
          const file = chosen.filePaths[0];
          if (path.extname(file).toLowerCase() !== ".xlsx")
            throw new Error(
              "Choose an .xlsx workbook. Native .gsheet files only open the browser.",
            );
          if (
            action === "choose" &&
            repo
              .profiles()
              .some(
                (other) =>
                  other.id !== id &&
                  path.resolve(other.workbookPath || db.root).toLowerCase() ===
                    path.resolve(file).toLowerCase(),
              )
          )
            throw new Error(
              "This workbook already belongs to another profile. Choose a separate workbook.",
            );
          repo.saveProfile({
            ...p,
            ...(action === "template"
              ? { templateWorkbookPath: file }
              : {
                  workbookPath: file,
                  workbookApproved: true,
                  workbookMode: "Local file" as const,
                }),
          });
          return {
            message:
              action === "template"
                ? "Workbook template selected."
                : "Workbook linked. Pull to import its rows.",
          };
        }
        if (action === "create") {
          const chosen = await dialog.showSaveDialog(window(), {
            title: "Create XLSX workbook · choose your Google Drive folder",
            defaultPath:
              (p.preferredName || p.name).replace(/[<>:"/\\|?*]/g, "_") +
              "-Applications.xlsx",
            filters: [{ name: "Excel workbook", extensions: ["xlsx"] }],
          });
          if (chosen.canceled || !chosen.filePath) return null;
          if (path.extname(chosen.filePath).toLowerCase() !== ".xlsx")
            throw new Error("Use an .xlsx filename.");
          repo.saveProfile({ ...p, workbookMode: "Local file" });
          await workbooks.create(id, chosen.filePath);
          return {
            message:
              "Four-tab workbook created. Drive for desktop handles cloud synchronization.",
          };
        }
        if (action === "unlink") {
          repo.saveProfile({ ...p, workbookPath: "", workbookApproved: false });
          return { message: "Workbook unlinked. The file was kept." };
        }
        if (action === "clearTemplate") {
          repo.saveProfile({ ...p, templateWorkbookPath: "" });
          return { message: "Template selection cleared." };
        }
        if (action === "open") {
          if (!p.workbookPath) throw new Error("Choose a workbook first.");
          const error = await shell.openPath(p.workbookPath);
          if (error) throw new Error(error);
          return { message: "Workbook opened." };
        }
        if (action === "pull") {
          const count = await workbooks.pull(id);
          return {
            message: count + " application rows imported from workbook.",
          };
        }
        await workbooks.push(id);
        return {
          message:
            "Workbook saved. Drive for desktop handles cloud synchronization.",
        };
      } catch (error) {
        repo.saveProfile({
          ...repo.profile(id),
          syncError: (error as Error).message.slice(0, 500),
        });
        throw error;
      }
    });
  });
  handle("career:config", (input) => {
    if (busy.size)
      throw new Error(
        "Wait for career operations to finish before changing connections.",
      );
    const v = z
      .object({
        model: z.string().trim().max(200),
        poeKey: z.string().trim().min(10).max(3000).optional(),
        googleClientId: z.string().trim().max(500),
        googleClientSecret: z.string().trim().max(1000).optional(),
        removePoe: z.boolean().optional(),
      })
      .parse(input);
    if (
      v.googleClientId &&
      !v.googleClientId.endsWith(".apps.googleusercontent.com")
    )
      throw new Error("Enter a Google Desktop OAuth client ID.");
    repo.db.transaction(() => {
      if (v.googleClientId !== repo.config().googleClientId)
        repo.db.connection
          .prepare("DELETE FROM career_secrets WHERE key LIKE 'google:%'")
          .run();
      if (v.poeKey) repo.setSecret("poe", v.poeKey);
      if (v.removePoe) repo.removeSecret("poe");
      if (v.googleClientSecret !== undefined) {
        if (v.googleClientSecret)
          repo.setSecret("google-client-secret", v.googleClientSecret);
        else repo.removeSecret("google-client-secret");
      }
      repo.saveConfig({ model: v.model, googleClientId: v.googleClientId });
    });
    return config();
  });
  handle("career:poe:test", () => poeModels(repo.secret("poe")));
  handle('career:serviceAccount',async value=>{
    const action=z.enum(['import','remove']).parse(value);
    if(busy.size||batch.running())throw new Error('Wait for profile operations to finish before changing credentials.');
    if(action==='remove'){repo.removeSecret('google-service-account');return {email:''};}
    const result=await dialog.showOpenDialog(window(),{title:'Import Google service account JSON key',properties:['openFile'],filters:[{name:'Google service account key',extensions:['json']}]});
    if(result.canceled)return {email:config().serviceAccountEmail};
    const file=result.filePaths[0],stat=await fs.promises.stat(file);
    if(!stat.isFile()||stat.size>100000)throw new Error('Choose a service account JSON file smaller than 100 KB.');
    const credentials=serviceCredentials(JSON.parse(await fs.promises.readFile(file,'utf8')));
    if(busy.size||batch.running())throw new Error('Wait for profile operations to finish before changing credentials.');
    repo.setSecret('google-service-account',JSON.stringify(credentials));
    return {email:credentials.client_email};
  });
  handle("career:sheet", async (profile, value) => {
    const id = uuid.parse(profile),
      action = z
        .enum(["connect", "disconnect", "create", "pull", "push", "open"])
        .parse(value);
    return locked(id, async () => {
      try {
        if (action === "connect") {
          await google.connect(id);
          return { message: "Google connected for this profile." };
        }
        if (action === "disconnect") {
          const revoked = await google.disconnect(id);
          return {
            message: revoked
              ? "Google disconnected and session revoked."
              : "Local session removed. Revoke Workfolio manually in your Google account; Google could not confirm revocation.",
          };
        }
        if (action === "create") {
          await sheets.create(id);
          return { message: "Workbook created and synchronized." };
        }
        const p = repo.profile(id);
        if (action === "open") {
          if (!p.sheetId) throw new Error("No workbook configured.");
          await shell.openExternal(
            "https://docs.google.com/spreadsheets/d/" + p.sheetId + "/edit",
          );
          return { message: "Workbook opened." };
        }
        if (action === "pull") {
          const n = await sheets.pull(id);
          return { message: n + " job rows imported." };
        }
        await sheets.push(id);
        return { message: "Workbook synchronized." };
      } catch (error) {
        if (repo.profiles().some((p) => p.id === id))
          repo.saveProfile({
            ...repo.profile(id),
            syncError: (error as Error).message.slice(0, 500),
          });
        throw error;
      }
    });
  });
  handle("career:rows:import", (profile, value, html) => {
    const id = uuid.parse(profile);
    unlocked(id);
    const rows = importLogRows(
      id,
      parseTsv(z.string().max(10_000_000).parse(value)),
      repo.applications(id),
      {
        date: profileToday(repo.profile(id)),
        excluded: html
          ? excludedClipboardLinks(z.string().max(10_000_000).parse(html))
          : undefined,
      },
    );
    repo.db.transaction(() => {
      for (const row of rows) repo.saveApplication(row);
    });
    return rows.length;
  });
  handle("career:rows:copy", (profile, input) => {
    const id = uuid.parse(profile);
    const options = z
        .object({
          date: z.string().optional(),
          ids: z.array(uuid).optional(),
          headers: z.boolean().optional(),
        })
        .parse(input || {}),
      all = repo.applications(id),
      rules = jobRuleReasons(repo.profile(id), all),
      apps = all.filter(
        (a) =>
          !a.excluded &&
          !rules.get(a.id)?.length &&
          (!options.date || a.date === options.date) &&
          (!options.ids || options.ids.includes(a.id)),
      ),
      rows = [
        ...(options.headers === false ? [] : [visibleLogHeaders]),
        ...apps.map((a, i) =>
          applicationRow(a, i, repo.profile(id)).slice(0, 15),
        ),
      ];
    return clipboard.write([
      new ClipboardItem({
        "text/plain": serializeTsv(rows, true),
        "text/html":
          "<table>" +
          rows
            .map(
              (row) =>
                "<tr>" +
                row
                  .map(
                    (v) =>
                      "<td>" +
                      String(v ?? "").replace(
                        /[&<>"']/g,
                        (c) =>
                          ({
                            "&": "&amp;",
                            "<": "&lt;",
                            ">": "&gt;",
                            '"': "&quot;",
                            "'": "&#39;",
                          })[c]!,
                      ) +
                      "</td>",
                  )
                  .join("") +
                "</tr>",
            )
            .join("") +
          "</table>",
      }),
    ]);
  });
  handle("career:url", async (value) => {
    const url = z.string().url().max(3000).parse(value),
      u = new URL(url);
    if (u.protocol === "file:") {
      const file = fileURLToPath(u),
        known = repo
          .profiles()
          .flatMap((p) => repo.documents(p.id))
          .some((d) => [d.resumePath, d.coverPath].includes(file));
      if (!known)
        throw new Error(
          "Only generated documents can be opened through file links.",
        );
      const error = await shell.openPath(file);
      if (error)
        throw new Error(
          "Generated document is missing or unavailable. Export it again from the saved version.",
        );
      return;
    }
    if (u.protocol !== "https:" || u.username || u.password)
      throw new Error("Use an HTTPS URL without credentials.");
    await shell.openExternal(url);
  });
  const batch = registerCareerBatch(handle, repo, window, {
    unlocked,
    locked,
    generate,
    sync,
    salary: async (id, key) =>
      locked(id, async () => {
        const p = repo.profile(id),
          a = repo.application(id, key);
        const reason = jobRuleReasons(p, repo.applications(id))
          .get(key)
          ?.join("; ");
        if (reason) throw new Error(reason);
        const result = await generateSalary(
          repo.secret("poe"),
          p.salaryModel || p.generationModel || repo.config().model,
          p,
          a,
        );
        repo.saveApplication({
          ...a,
          salaryMin: result.min,
          salaryMax: result.max,
          salaryPeriod: result.period,
          salarySource: result.source,
          salaryExplanation: result.explanation,
        });
      }),
  });
  return { busy: () => busy.size > 0 || batch.running() };
}
