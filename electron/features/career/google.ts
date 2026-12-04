import { backgroundSheetRead } from "./backgroundSheetReader";
import { generationControl } from "./generationControl";
import { GoogleSheetsQuota } from "./sheetsQuota";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomBytes } from "node:crypto";
import type { CareerRepository } from "./repository";
import { apiJson } from "./poe";
import {serviceAccountKey} from "./serviceAccountKey";
import { serviceAccessToken } from "./serviceAccount";

type GoogleSession = { token: string; expiresAt: number; quota: GoogleSheetsQuota };
export class CareerGoogle {
  private quotas = new Map<string, GoogleSheetsQuota>();
  private serviceTokens = new Map<string, GoogleSession>();
  private pending = new Map<string, Promise<GoogleSession>>();
  private requestSequence = 0;
  constructor(
    private repo: CareerRepository,
    private diagnostic: (message: string) => void = () => {},
  ) {}
  private trace(message: string) {
    try {
      this.diagnostic(message);
    } catch {
      /* Diagnostics only. */
    }
  }
  connected(id: string) {
    return this.repo.hasSecret(serviceAccountKey(this.repo.profile(id).googleServiceAccount));
  }
  async token(id: string): Promise<string> {
    return (await this.session(id)).token;
  }
  private async session(id: string): Promise<GoogleSession> {
    const source = this.repo.secret(serviceAccountKey(this.repo.profile(id).googleServiceAccount));
    if (!source)
      throw new Error("Import your Google service-account JSON key first.");
    const signature = createHash("sha256").update(source).digest("hex");
    const now = Date.now();
    for (const [key, value] of this.serviceTokens) if (value.expiresAt <= now) this.serviceTokens.delete(key);
    const cached = this.serviceTokens.get(signature);
    if (cached) return cached;
    const existing = this.pending.get(signature);
    if (existing) return existing;
    const promise=serviceAccessToken(source).then(token=>{
      const account = source.trimStart().startsWith("{") ? JSON.parse(source).client_email || signature : signature;
      const quota = this.quotas.get(account) || new GoogleSheetsQuota();
      this.quotas.set(account, quota);
      const session = { token, quota, expiresAt: Date.now() + 50 * 60000 };
      this.serviceTokens.set(signature, session);
      return session;
    });
    this.pending.set(signature,promise);
    try {return await promise;}
    finally {this.pending.delete(signature);}
  }
  async request(
    id: string,
    url: string,
    method = "GET",
    body?: unknown,
    retry = true,
  ) {
    const requestId = ++this.requestSequence;
    const parsed = new URL(url);
    const ranges = parsed.searchParams.getAll("ranges");
    const path = decodeURIComponent(parsed.pathname);
    const label = `[Sheets request ${requestId} / ${id}]`;
    const describe = path.includes("/values/")
      ? path.slice(path.indexOf("/values/") + 8)
      : ranges.length
        ? ranges.join(", ")
        : parsed.hostname === "www.googleapis.com"
          ? "Drive revision/metadata"
          : path.split("/").at(-1) +
            " / " +
            (parsed.searchParams.get("fields") || "batch");
    const began = performance.now();
    const trace = (message: string) => this.trace(`${label} ${message}`);
    trace(`${method} ${describe}: start; authenticating`);
    try {
      const {token, quota} = await this.session(id);
      trace(
        `authentication ready after ${Math.round(performance.now() - began)} ms`,
      );
      const result = await apiJson(
        url,
        {
          method,
          headers: {
            Authorization: "Bearer " + token,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
        retry ? 0 : 2,
        {
          ...(parsed.hostname === "sheets.googleapis.com"
            ? {
                beforeAttempt: async () => {
                  const queued = performance.now();
                  await quota.take(
                    method === "GET" ? "read" : "write",
                    generationControl.getStore()?.signal,
                    (ms) =>
                      trace(
                        `QUOTA WAIT ${ms} ms: shared ${method === "GET" ? "read" : "write"} budget exhausted (55 requests / 60 seconds)`,
                      ),
                  );
                  trace(
                    `quota permit granted; queued ${Math.round(performance.now() - queued)} ms`,
                  );
                },
                maxRetries: retry ? 5 : 2,
                maxResponseBytes: 2000000,
                timeoutMs: 185000,
              }
            : {}),
          diagnostic: trace,
        },
      );
      trace(`complete in ${Math.round(performance.now() - began)} ms`);
      return result;
    } catch (error) {
      trace(
        `FAILED after ${Math.round(performance.now() - began)} ms: ${(error as Error).name}: ${(error as Error).message}`,
      );
      throw error;
    }
  }

  async findSyncedPdf(
    id: string,
    folders: string[],
    name: string,
    bytes: Buffer,
    signal?: AbortSignal,
    timeoutMs = 120000,
  ) {
    const root = this.repo.profile(id).driveFolderId;
    if (!root)
      throw new Error(
        "Set the Google Drive folder matching your local synced output folder in Edit connection.",
      );
    const checksum = createHash("md5").update(bytes).digest("hex");
    const quote = (value: string) =>
      "'" + value.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
    const deadline = Date.now() + timeoutMs;
    let resolvedParent = root,
      resolvedFolders = 0;
    do {
      signal?.throwIfAborted();
      let parent = resolvedParent;
      let found = false;
      for (const [index, part] of [...folders, name + ".pdf"].entries()) {
        if (index < resolvedFolders) continue;
        signal?.throwIfAborted();
        const last = index === folders.length;
        const query = new URLSearchParams({
          q:
            quote(parent) +
            " in parents and trashed = false and name = " +
            quote(part) +
            " and mimeType = " +
            quote(
              last ? "application/pdf" : "application/vnd.google-apps.folder",
            ),
          fields: "files(id,md5Checksum),nextPageToken",
          pageSize: "100",
          supportsAllDrives: "true",
          includeItemsFromAllDrives: "true",
        });
        const result = await this.request(
          id,
          "https://www.googleapis.com/drive/v3/files?" + query,
        );
        const files = (result.files || []) as {
          id: string;
          md5Checksum?: string;
        }[];
        if (files.length > 1 || result.nextPageToken)
          throw new Error(
            "Multiple Google Drive items match " +
              part +
              ". Remove duplicate names in the output folder before retrying.",
          );
        if (!files.length) break;
        parent = files[0].id;
        if (!last) {
          resolvedParent = parent;
          resolvedFolders = index + 1;
        }
        if (last && files[0].md5Checksum === checksum) found = true;
      }
      if (found)
        return {
          id: parent,
          url: "https://drive.google.com/file/d/" + parent + "/view",
        };
      if (Date.now() >= deadline) break;
      await delay(Math.min(3000, deadline - Date.now()), undefined, { signal });
    } while (Date.now() <= deadline);
    throw Object.assign(
      new Error(
        "PDF saved locally, but Google Drive for desktop has not synced it yet. Check Drive sync and folder sharing, then retry.",
      ),
      { code: "ETIMEDOUT" },
    );
  }
  async readTab(id: string, tab: "Overview" | "Blacklist") {
    const {token, quota} = await this.session(id);
    return backgroundSheetRead(this.repo.profile(id).sheetId, tab, token, () =>
      quota.take("read"),
    );
  }
  async validateFolder(id: string) {
    const folder = this.repo.profile(id).driveFolderId;
    if (!folder)
      throw new Error(
        "Set this profile's Google Drive output folder before generating.",
      );
    const data = await this.request(
      id,
      "https://www.googleapis.com/drive/v3/files/" +
        folder +
        "?supportsAllDrives=true&fields=id,mimeType,driveId,capabilities(canAddChildren)",
    );
    if (
      data.mimeType !== "application/vnd.google-apps.folder" ||
      !data.capabilities?.canAddChildren
    )
      throw new Error(
        "The Drive output folder is not editable by the connected Google account.",
      );
    return data;
  }
  async uploadPdf(id: string, name: string, bytes: Buffer, fileId?: string) {
    const folder = this.repo.profile(id).driveFolderId;
    const token = await this.token(id),
      boundary = "workfolio-" + randomBytes(16).toString("hex");
    const body = Buffer.concat([
      Buffer.from(
        "--" +
          boundary +
          "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
          JSON.stringify({
            name,
            mimeType: "application/pdf",
            ...(!fileId && folder ? { parents: [folder] } : {}),
          }) +
          "\r\n--" +
          boundary +
          "\r\nContent-Type: application/pdf\r\n\r\n",
      ),
      bytes,
      Buffer.from("\r\n--" + boundary + "--"),
    ]);
    // Uploads are not retried blindly: a failed POST may have created a remote file.
    const r = await apiJson(
      "https://www.googleapis.com/upload/drive/v3/files" +
        (fileId ? "/" + fileId : "") +
        "?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink",
      {
        method: fileId ? "PATCH" : "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "multipart/related; boundary=" + boundary,
        },
        body: new Uint8Array(body),
      },
      fileId ? 0 : 2,
    );
    if (typeof r.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(r.id))
      throw new Error("Google Drive did not return a valid file ID.");
    return {
      id: r.id,
      url: "https://drive.google.com/file/d/" + r.id + "/view",
    };
  }
}
