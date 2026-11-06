import type { BrowserWindow } from "electron";
import { z } from "zod";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { careerSheetTemplateUrl } from "../../../shared/careerSheetTemplate";
import { CareerRepository, strongPassword } from "./repository";
import { careerDialog, careerShell, readCareerClipboard } from "./workerHost";

export function registerCareerLocalActions(handle: (name: string, callback: (...args: any[]) => any) => void, repo: CareerRepository, window: () => BrowserWindow, pullSheet?: (id: string) => Promise<unknown>) {
  handle("career:clipboard:read", () => readCareerClipboard());
  handle("career:password", () => strongPassword());
  handle("career:sheet-template:open", () => careerShell.openExternal(careerSheetTemplateUrl));
  // Opening an existing sheet needs no generation lock; refreshing it still does.
  if (pullSheet) handle("career:sheet", async (value, kind) => {
    const id = z.string().uuid().parse(value), action = z.enum(["open", "pull"]).parse(kind);
    if (action === "pull") return pullSheet(id);
    await careerShell.openExternal("https://docs.google.com/spreadsheets/d/" + repo.profile(id).sheetId + "/edit");
    return { message: "Google Sheet opened." };
  });
  handle("career:folder:choose", async () => {
    const result = await careerDialog.showOpenDialog(window(), {
      title: "Select local resume and cover letter folder",
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  handle("career:url", async value => {
    const url = z.string().url().max(3000).parse(value), parsed = new URL(url);
    if (parsed.protocol === "file:") {
      const local = fileURLToPath(parsed);
      const known = repo.db.connection.prepare(
        "SELECT 1 FROM career_documents WHERE json_extract(data,'$.resumePath')=? OR json_extract(data,'$.coverPath')=?",
      ).get(local, local);
      if (!known || path.extname(local).toLowerCase() !== ".pdf")
        throw new Error("This local PDF is not available in the workspace. Regenerate it first.");
      const error = await careerShell.openPath(local);
      if (error) throw new Error(error);
      return;
    }
    if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password)
      throw new Error("Use an HTTP or HTTPS URL without credentials.");
    await careerShell.openExternal(url);
  });
}
