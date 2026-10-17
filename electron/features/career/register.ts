import { dialog, clipboard, shell, type BrowserWindow } from "electron";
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
import { generateCareer, poeModels } from "./poe";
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
  handle("career:profile:save", (value, privateData) => {
    const p = profileSchema.parse(value);
    unlocked(p.id);
    const old = repo.profiles().find((x) => x.id === p.id);
    if (
      p.workbookPath !== (old?.workbookPath || "") ||
      p.templateWorkbookPath !== (old?.templateWorkbookPath || "") ||
      p.workbookApproved !== (old?.workbookApproved || false)
    )
      throw new Error("Choose workbook paths using the file picker.");
    return repo.saveProfile(
      p,
      privateData === undefined ? undefined : privateSchema.parse(privateData),
    );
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
  handle("career:generate", async (profile, application, resumeId, coverId) => {
    const id = uuid.parse(profile),
      appId = uuid.parse(application),
      resume = resumeId ? uuid.parse(resumeId) : undefined,
      cover = coverId ? uuid.parse(coverId) : undefined;
    return locked(id, async () => {
      const p = repo.profile(id),
        a = repo.application(id, appId),
        reason = blockedReason(p, a);
      if (reason) throw new Error(reason);
      if (a.validity !== "Valid")
        throw new Error(
          "Check this job link first or explicitly mark it Valid after reviewing the posting.",
        );
      if (!a.description.trim())
        throw new Error("Add the job description before generating.");
      if (!p.experience.trim())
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
      const resumeHtml = find(resume, "resume"),
        coverHtml = find(cover, "cover"),
        model = repo.config().model,
        result = await generateCareer(repo.secret("poe"), model, p, a);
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
          status:
            a.status === "Saved" || a.status === "Preparing"
              ? "Ready"
              : a.status,
        });
        return d;
      });
      let syncError: string | undefined;
      if (p.autoSync && hasWorkbook(p)) {
        try {
          await sync(id);
        } catch (error) {
          syncError = (error as Error).message;
          repo.saveProfile({ ...repo.profile(id), syncError });
        }
      }
      return { document, syncError };
    });
  });
  handle("career:drive:upload", async (value) => {
    const d = repo.document(uuid.parse(value));
    return locked(d.profileId, async () => {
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
      if (p.autoSync && hasWorkbook(p)) {
        try {
          await sync(p.id);
        } catch (error) {
          syncError = (error as Error).message;
          repo.saveProfile({ ...repo.profile(p.id), syncError });
        }
      }
      return { ...urls, syncError };
    });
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
    const html = sanitizeDocument(fs.readFileSync(file, "utf8"));
    unlocked(id);
    if (kind === "linkedin") {
      const text = await extractLinkedinText(html);
      return repo.saveProfile({
        ...repo.profile(id),
        linkedinHtml: html,
        linkedinText: text,
      });
    }
    if (!/\{\{(content|resume|coverLetter)\}\}/.test(html))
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
  handle("career:template:delete", (profile, value) => {
    const id = uuid.parse(profile);
    unlocked(id);
    repo.deleteTemplate(id, uuid.parse(value));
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
  handle("career:rows:import", (profile, value) => {
    const id = uuid.parse(profile);
    unlocked(id);
    const rows = importLogRows(
      id,
      parseTsv(z.string().max(10_000_000).parse(value)),
      repo.applications(id),
    );
    repo.db.transaction(() => {
      for (const row of rows) repo.saveApplication(row);
    });
    return rows.length;
  });
  handle("career:rows:copy", (profile) => {
    const id = uuid.parse(profile);
    clipboard.writeText(
      serializeTsv(
        [logHeaders, ...repo.applications(id).map(applicationRow)],
        true,
      ),
    );
  });
  handle("career:url", async (value) => {
    const url = z.string().url().max(3000).parse(value),
      u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password)
      throw new Error("Use an HTTPS URL without credentials.");
    await shell.openExternal(url);
  });
  return { busy: () => busy.size > 0 };
}
