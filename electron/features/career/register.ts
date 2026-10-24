import { dialog, clipboard, shell, type BrowserWindow } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  profileSchema,
  applicationSchema,
  privateSchema,
  type CareerApplication,
  type SheetActionResult,
} from "../../../shared/career";
import { jobRuleReasons } from "../../../shared/careerRules";
import { CareerRepository, strongPassword } from "./repository";
import { CareerGoogle } from "./google";
import { NativeCareerSheets } from "./nativeSheets";
import { serviceCredentials } from "./serviceAccount";
import { registerCareerBatch } from "./batch";
import {
  generateCareer,
  generateSalary,
  poeModels,
  professionalData,
} from "./poe";
import { renderDocument, printDocument, sanitizeDocument } from "./documents";
import { normalizeTemplate } from "./templateImport";
import { presetHtml, templatePresets } from "./templatePresets";
import { applicationRow, serializeTsv } from "./tabular";
import { visibleLogHeaders } from "../../../shared/careerWorkbook";
import type { WorkspaceDatabase } from "../../infrastructure/database";
type Handle = (channel: string, callback: (...args: any[]) => unknown) => void;
const uuid = z.string().uuid(),
  ids = z.array(uuid).min(1).max(500),
  rowsSchema = z
    .array(
      z
        .array(
          z.preprocess(
            (value) => (value == null ? "" : value),
            z.string().max(100000),
          ),
        )
        .max(6),
    )
    .max(50000);

export function registerCareer(
  handle: Handle,
  db: WorkspaceDatabase,
  window: () => BrowserWindow,
) {
  const repo = new CareerRepository(db),
    google = new CareerGoogle(repo),
    sheets = new NativeCareerSheets(repo, google),
    busy = new Set<string>();
  const config = () => ({
    ...repo.config(),
    poeConfigured: repo.hasSecret("poe"),
    googleSecretConfigured: repo.hasSecret("google-client-secret"),
    serviceAccountEmail: repo.hasSecret("google-service-account")
      ? JSON.parse(repo.secret("google-service-account")).client_email
      : "",
  });
  const unlocked = (id: string) => {
    if (busy.has(id))
      throw new Error(
        "This profile already has a Google Sheets operation in progress.",
      );
  };
  async function locked<T>(id: string, fn: () => Promise<T>) {
    unlocked(id);
    busy.add(id);
    try {
      return await fn();
    } finally {
      busy.delete(id);
    }
  }
  async function many(
    value: unknown,
    action: (id: string) => Promise<string>,
  ): Promise<SheetActionResult[]> {
    const results: SheetActionResult[] = [];
    for (const id of [...new Set(ids.parse(value))]) {
      repo.profile(id);
      try {
        const message = await locked(id, () => action(id));
        results.push({ profileId: id, message });
      } catch (error) {
        const message = (error as Error).message;
        repo.saveProfile({
          ...repo.profile(id),
          syncError: message.slice(0, 500),
        });
        results.push({ profileId: id, message, error: message });
      }
    }
    return results;
  }
  handle("career:snapshot", (value) => {
    const id = value === undefined ? undefined : uuid.parse(value);
    return {
      profiles: repo.profiles(),
      applications: id ? sheets.applications(id) : [],
      documents: id ? repo.documents(id) : [],
      templates: id ? repo.templates(id) : [],
      googleConnected: id ? google.connected(id) : false,
      config: config(),
      sheet: id ? sheets.summary(id) : undefined,
    };
  });
  handle("career:profile:save", async (value) => {
    const p = profileSchema.parse(value);
    if (!p.sheetId || !p.driveFolderId)
      throw new Error(
        "Each profile requires a native Google Sheet URL and a Google Drive output folder.",
      );
    if (
      repo
        .profiles()
        .some((other) => other.id !== p.id && other.sheetId === p.sheetId)
    )
      throw new Error(
        "This Google Sheet is already linked to another profile.",
      );
    return locked(p.id, async () => {
      const old = repo.profiles().find((row) => row.id === p.id);
      if (
        old &&
        old.sheetId === p.sheetId &&
        p.tailoringPrompt !== old.tailoringPrompt
      ) {
        const expected = await sheets.readInfo(p.id),
          rows = expected.map((row) => [...row]);
        const index = rows.findIndex((row) =>
          /^bidprompt$/i.test((row[0] || "").replace(/[^a-z]/gi, "")),
        );
        if (index >= 0) rows[index][1] = p.tailoringPrompt;
        else rows.push(["Bid Prompt:", p.tailoringPrompt]);
        await sheets.writeInfo(p.id, rows, expected);
      }
      repo.saveProfile(p);
      try {
        await sheets.pull(p.id);
      } catch (error) {
        repo.saveProfile({
          ...repo.profile(p.id),
          syncError: (error as Error).message.slice(0, 500),
        });
        throw error;
      }
      return repo.profile(p.id);
    });
  });
  handle("career:private", (value) => repo.privateProfile(uuid.parse(value)));
  handle("career:password", () => strongPassword());
  handle("career:profile:delete", async (value) => {
    const id = uuid.parse(value);
    unlocked(id);
    const answer = await dialog.showMessageBox(window(), {
      type: "warning",
      buttons: ["Cancel", "Unlink profile"],
      defaultId: 0,
      cancelId: 0,
      message: "Unlink " + repo.profile(id).name + "?",
      detail:
        "Removes this local profile and cache. The Google Sheet and Drive documents are preserved.",
    });
    if (answer.response !== 1) return false;
    repo.deleteProfile(id);
    db.connection
      .prepare("DELETE FROM career_settings WHERE key=?")
      .run("native-sheet:" + id);
    return true;
  });
  handle("career:sheets:refresh", (value) =>
    many(value, async (id) => {
      const state = await sheets.pull(id);
      return (
        state.applicationIds.length + " jobs refreshed from Google Sheets."
      );
    }),
  );
  handle("career:info:read", (value) =>
    locked(uuid.parse(value), () => sheets.readInfo(uuid.parse(value))),
  );
  handle("career:info:write", (value, rows, expected) =>
    locked(uuid.parse(value), () =>
      sheets.writeInfo(
        uuid.parse(value),
        rowsSchema.parse(rows),
        rowsSchema.parse(expected),
      ),
    ),
  );
  handle("career:blacklist:read", (value) =>
    locked(uuid.parse(value), () => sheets.readBlacklist(uuid.parse(value))),
  );
  handle("career:blacklist:write", (value, rows, expected) =>
    locked(uuid.parse(value), () =>
      sheets.writeBlacklist(
        uuid.parse(value),
        rowsSchema.parse(rows),
        rowsSchema.parse(expected),
      ),
    ),
  );
  handle("career:blacklist:common", (value, input) => {
    const companies = [
      ...new Set(
        z.array(z.string().trim().min(1).max(500)).max(5000).parse(input),
      ),
    ];
    repo.setGlobalBlacklist(companies);
    return many(value, async (id) => {
      await sheets.writeCommon(id, companies);
      repo.setGlobalBlacklist(companies);
      return "Common blacklist updated in Google Sheets.";
    });
  });
  handle("career:sheet:removeRed", (value, selection) => {
    const selected =
      selection === undefined
        ? undefined
        : z.array(uuid).max(50000).parse(selection);
    return many(value, async (id) => {
      const targets = sheets
        .applications(id)
        .filter((a) => !selected || selected.includes(a.id))
        .map((a) => a.id);
      const n = await sheets.remove(id, targets, true);
      return n + " red/struck rows removed from Google Sheets.";
    });
  });
  handle("career:application:save", (value) => {
    const a = applicationSchema.parse(value);
    return locked(a.profileId, async () => {
      const old = repo.application(a.profileId, a.id);
      await sheets.updateApplications(a.profileId, [a], undefined, [old]);
      await sheets.pull(a.profileId);
      return repo.application(a.profileId, a.id);
    });
  });
  handle("career:rows:copy", (value, options = {}) => {
    const id = uuid.parse(value),
      selection = z
        .object({
          date: z.string().optional(),
          ids: z.array(uuid).optional(),
          headers: z.boolean().optional(),
        })
        .parse(options);
    const rows = sheets
      .applications(id)
      .filter(
        (a) =>
          (!selection.date || a.date === selection.date) &&
          (!selection.ids || selection.ids.includes(a.id)),
      )
      .map((a, index) =>
        applicationRow(a, index, repo.profile(id)).slice(0, 15),
      );
    if (selection.headers) rows.unshift([...visibleLogHeaders]);
    clipboard.writeText(serializeTsv(rows, true));
  });
  async function status(id: string, app: CareerApplication) {
    await sheets.updateApplications(id, [app], [12, 13, 14]);
  }
  async function uploadDocument(id: string) {
    const d = repo.document(id),
      p = repo.profile(d.profileId),
      urls = {
        resumeUrl: repo.application(p.id, d.applicationId).resumeUrl,
        coverUrl: repo.application(p.id, d.applicationId).coverUrl,
      };
    await google.validateFolder(p.id);
    for (const kind of ["resume", "cover"] as const) {
      const saved = repo.document(id),
        file = await google.uploadPdf(
          p.id,
          [
            p.preferredName || p.name,
            repo.application(p.id, d.applicationId).company,
            kind,
          ].join("-") + ".pdf",
          await printDocument(kind === "resume" ? d.resumeHtml : d.coverHtml),
          kind === "resume" ? saved.resumeDriveId : saved.coverDriveId,
        );
      repo.documentDriveId(d.id, kind, file.id);
      urls[kind === "resume" ? "resumeUrl" : "coverUrl"] = file.url;
      await sheets.updateApplications(
        p.id,
        [{ ...repo.application(p.id, d.applicationId), ...urls }],
        [10, 11],
      );
    }
    return urls;
  }
  async function generate(id: string, key: string) {
    return locked(id, async () => {
      await sheets.pull(id);
      const p = repo.profile(id),
        a = repo.application(id, key),
        reason = jobRuleReasons(p, sheets.applications(id))
          .get(key)
          ?.join("; ");
      if (reason) throw new Error(reason);
      if (a.validity !== "Valid")
        throw new Error("Check the posting before generating.");
      if (
        !p.experience.trim() &&
        !p.employment.length &&
        !p.tailoringPrompt.trim()
      )
        throw new Error(
          "Add verified experience to the Info tab or the profile Bid Prompt before generating.",
        );
      await google.validateFolder(id);
      const templates = repo.templates(id),
        resume = templates.find(
          (t) => t.id === p.defaultResumeTemplate && t.kind === "resume",
        )?.html,
        cover = templates.find(
          (t) => t.id === p.defaultCoverTemplate && t.kind === "cover",
        )?.html,
        model = p.generationModel || repo.config().model;
      const sourceHash = createHash("sha256")
        .update(
          JSON.stringify({
            profile: professionalData(p),
            prompt: p.tailoringPrompt,
            description: a.description,
            title: a.title,
            company: a.company,
            model,
            resume,
            cover,
          }),
        )
        .digest("hex");
      await status(id, {
        ...a,
        processingStatus: "Processing",
        error: "",
        lastRunAt: Date.now(),
      });
      try {
        let document =
          a.processingStatus === "Error"
            ? repo
                .documents(id)
                .find(
                  (d) => d.applicationId === key && d.sourceHash === sourceHash,
                )
            : undefined;
        if (!document) {
          const result = await generateCareer(repo.secret("poe"), model, p, a);
          document = repo.saveDocument({
            id: randomUUID(),
            profileId: id,
            applicationId: key,
            createdAt: Date.now(),
            model,
            sourceHash,
            result,
            resumeHtml: renderDocument(p, a, result, "resume", resume),
            coverHtml: renderDocument(p, a, result, "cover", cover),
          });
        }
        await uploadDocument(document.id);
        await status(id, {
          ...repo.application(id, key),
          processingStatus: "DONE",
          error: "",
          lastRunAt: Date.now(),
        });
        return { document: repo.document(document.id), syncError: undefined };
      } catch (error) {
        const failed = {
          ...repo.application(id, key),
          processingStatus: "Error" as const,
          error: (error as Error).message,
          lastRunAt: Date.now(),
        };
        repo.saveApplication(failed);
        try {
          await status(id, failed);
        } catch {
          /* Keep the original failure; a refresh/retry reconciles the remote status. */
        }
        throw error;
      }
    });
  }
  handle("career:generate", (id, key) =>
    generate(uuid.parse(id), uuid.parse(key)),
  );
  handle("career:drive:upload", (value) => {
    const d = repo.document(uuid.parse(value));
    return locked(d.profileId, () => uploadDocument(d.id));
  });
  handle("career:html", async (value, kind) => {
    const id = uuid.parse(value),
      type = z.enum(["resume", "cover"]).parse(kind);
    unlocked(id);
    const chosen = await dialog.showOpenDialog(window(), {
      title: "Import " + type + " HTML template",
      properties: ["openFile"],
      filters: [{ name: "HTML template", extensions: ["html", "htm"] }],
    });
    if (chosen.canceled) return null;
    const file = chosen.filePaths[0];
    if ((await fs.stat(file)).size > 2000000)
      throw new Error("Template must be smaller than 2 MB.");
    unlocked(id);
    return repo.saveTemplate({
      id: randomUUID(),
      profileId: id,
      name: path.basename(file),
      kind: type,
      html: sanitizeDocument(
        normalizeTemplate(await fs.readFile(file, "utf8"), type),
      ),
    });
  });
  handle("career:template:preset", (value, kind, preset) => {
    const id = uuid.parse(value),
      type = z.enum(["resume", "cover"]).parse(kind),
      name = z.string().parse(preset);
    unlocked(id);
    repo.saveTemplate({
      id: randomUUID(),
      profileId: id,
      name: templatePresets[name]?.name || name,
      kind: type,
      html: presetHtml(type, name),
    });
  });
  handle("career:template:delete", (profile, value) => {
    const id = uuid.parse(profile);
    unlocked(id);
    repo.deleteTemplate(id, uuid.parse(value));
  });
  handle("career:url", async (value) => {
    const url = z.string().url().max(3000).parse(value),
      parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password)
      throw new Error("Use an HTTPS URL without credentials.");
    await shell.openExternal(url);
  });
  handle("career:config", (input) => {
    if (busy.size || batch.running())
      throw new Error("Wait for profile operations to finish.");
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
    db.transaction(() => {
      if (v.poeKey) repo.setSecret("poe", v.poeKey);
      if (v.removePoe) repo.removeSecret("poe");
      if (v.googleClientSecret !== undefined) {
        if (v.googleClientSecret)
          repo.setSecret("google-client-secret", v.googleClientSecret);
        else repo.removeSecret("google-client-secret");
      }
      if (v.googleClientId !== repo.config().googleClientId)
        db.connection
          .prepare("DELETE FROM career_secrets WHERE key LIKE 'google:%'")
          .run();
      repo.saveConfig({ model: v.model, googleClientId: v.googleClientId });
    });
    return config();
  });
  handle("career:poe:test", () => poeModels(repo.secret("poe")));
  handle("career:serviceAccount", async (value) => {
    if (busy.size || batch.running())
      throw new Error("Wait for profile operations to finish.");
    const action = z.enum(["import", "remove"]).parse(value);
    if (action === "remove") {
      repo.removeSecret("google-service-account");
      return { email: "" };
    }
    const chosen = await dialog.showOpenDialog(window(), {
      title: "Import Google service-account JSON key",
      properties: ["openFile"],
      filters: [{ name: "Service-account key", extensions: ["json"] }],
    });
    if (chosen.canceled) return { email: config().serviceAccountEmail };
    const file = chosen.filePaths[0];
    if ((await fs.stat(file)).size > 100000)
      throw new Error("Service-account JSON must be smaller than 100 KB.");
    const credentials = serviceCredentials(
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    if (busy.size || batch.running())
      throw new Error("Wait for profile operations to finish.");
    repo.setSecret("google-service-account", JSON.stringify(credentials));
    return { email: credentials.client_email };
  });
  handle("career:sheet", async (value, kind) => {
    const id = uuid.parse(value),
      action = z.enum(["connect", "disconnect", "pull", "open"]).parse(kind);
    return locked(id, async () => {
      if (action === "connect") {
        await google.connect(id);
        await sheets.pull(id);
        return { message: "Google user connected to this profile." };
      }
      if (action === "disconnect") {
        await google.disconnect(id);
        return {
          message:
            "Google user disconnected; the shared service account remains available.",
        };
      }
      if (action === "open") {
        await shell.openExternal(
          "https://docs.google.com/spreadsheets/d/" +
            repo.profile(id).sheetId +
            "/edit",
        );
        return { message: "Google Sheet opened." };
      }
      await sheets.pull(id);
      return { message: "Google Sheet refreshed." };
    });
  });
  const batch = registerCareerBatch(handle, repo, window, {
    unlocked,
    locked,
    generate,
    applications: (id) => sheets.applications(id),
    append: (id, apps) => sheets.append(id, apps),
    remove: (id, apps) => sheets.remove(id, apps),
    sync: (id) => sheets.pull(id),
    prepared: async (id, app) => {
      await sheets.updateApplications(id, [app], [2, 3, 5, 6, 7, 13, 14]);
    },
    salary: (id, key) =>
      locked(id, async () => {
        const p = repo.profile(id),
          a = repo.application(id, key),
          reason = jobRuleReasons(p, sheets.applications(id))
            .get(key)
            ?.join("; ");
        if (reason) throw new Error(reason);
        const result = await generateSalary(
          repo.secret("poe"),
          p.salaryModel || p.generationModel || repo.config().model,
          p,
          a,
        );
        await sheets.updateApplications(
          id,
          [
            {
              ...a,
              salaryMin: result.min,
              salaryMax: result.max,
              salaryPeriod: result.period,
              salarySource: result.source,
              salaryExplanation: result.explanation,
            },
          ],
          [7],
        );
      }),
  });
  return { busy: () => !!busy.size || batch.running() };
}
