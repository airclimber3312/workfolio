import http from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { shell } from "electron";
import type { CareerRepository } from "./repository";
import { apiJson } from "./poe";
import { serviceAccessToken } from "./serviceAccount";

type Token = {
  access_token: string;
  refresh_token?: string;
  expiresAt: number;
  scope?: string;
};
const scopes = [
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive",
];
export class CareerGoogle {
  private refreshing = new Map<string, Promise<string>>();
  private connecting = new Set<string>();
  private serviceToken?: { source: string; token: string; expiresAt: number };
  constructor(private repo: CareerRepository) {}
  connected(id: string) {
    return (
      this.repo.hasSecret("google-service-account") ||
      this.repo.hasSecret("google:" + id)
    );
  }
  async connect(id: string) {
    this.repo.profile(id);
    if (this.connecting.has(id))
      throw new Error(
        "Google connection is already in progress for this profile.",
      );
    const config = this.repo.config();
    if (!config.googleClientId)
      throw new Error(
        "Save a Google Desktop OAuth client ID in Connections first.",
      );
    this.connecting.add(id);
    const state = randomBytes(32).toString("base64url"),
      verifier = randomBytes(48).toString("base64url"),
      challenge = createHash("sha256").update(verifier).digest("base64url");
    const callbackPath = "/oauth/" + randomBytes(16).toString("hex");
    let server: http.Server | undefined,
      timer: ReturnType<typeof setTimeout> | undefined;
    try {
      let resolveCode: (code: string) => void = () => {},
        rejectCode: (error: Error) => void = () => {};
      const codePromise = new Promise<string>((resolve, reject) => {
        resolveCode = resolve;
        rejectCode = reject;
      });
      void codePromise.catch(() => {});
      server = http.createServer((request, response) => {
        const u = new URL(request.url || "/", "http://127.0.0.1");
        if (
          request.method !== "GET" ||
          u.pathname !== callbackPath ||
          u.searchParams.get("state") !== state
        ) {
          response.writeHead(400);
          response.end("Invalid OAuth callback.");
          return;
        }
        response.setHeader("Content-Security-Policy", "default-src 'none'");
        response.setHeader("Cache-Control", "no-store");
        if (u.searchParams.has("error")) {
          response.end("Connection declined. Return to Workfolio.");
          rejectCode(new Error("Google authorization was declined."));
          return;
        }
        const code = u.searchParams.get("code");
        if (!code) {
          response.writeHead(400);
          response.end("Missing authorization code.");
          return;
        }
        response.end(
          "Google connected. You can close this page and return to Workfolio.",
        );
        resolveCode(code);
      });
      const listener = server;
      await new Promise<void>((resolve, reject) => {
        listener.once("error", reject);
        listener.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Could not open secure local OAuth callback.");
      const redirect = "http://127.0.0.1:" + address.port + callbackPath;
      timer = setTimeout(
        () =>
          rejectCode(
            new Error("Google connection timed out. Try Connect again."),
          ),
        180000,
      );
      const query = new URLSearchParams({
        client_id: config.googleClientId,
        redirect_uri: redirect,
        response_type: "code",
        scope: scopes.join(" "),
        access_type: "offline",
        prompt: "consent select_account",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      await shell.openExternal(
        "https://accounts.google.com/o/oauth2/v2/auth?" + query,
      );
      const code = await codePromise;
      const tokens = await this.exchange({
        code,
        client_id: config.googleClientId,
        redirect_uri: redirect,
        grant_type: "authorization_code",
        code_verifier: verifier,
      });
      if (!tokens.refresh_token)
        throw new Error(
          "Google did not provide an offline session. Reconnect and grant consent.",
        );
      this.repo.profile(id);
      this.repo.setSecret(
        "google:" + id,
        JSON.stringify({
          ...tokens,
          expiresAt: Date.now() + Number(tokens.expires_in || 3600) * 1000,
        }),
      );
    } finally {
      if (timer) clearTimeout(timer);
      server?.close();
      server?.closeAllConnections();
      this.connecting.delete(id);
    }
  }
  private exchange(values: Record<string, string>) {
    const secret = this.repo.secret("google-client-secret");
    return apiJson("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ...values,
        ...(secret ? { client_secret: secret } : {}),
      }),
    });
  }
  async token(id: string): Promise<string> {
    this.repo.profile(id);
    if (
      this.repo.hasSecret?.("google-service-account") &&
      !this.repo.hasSecret?.("google:" + id)
    ) {
      const source = this.repo.secret("google-service-account");
      if (
        this.serviceToken?.source === source &&
        this.serviceToken.expiresAt > Date.now()
      )
        return this.serviceToken.token;
      const token = await serviceAccessToken(source);
      this.serviceToken = { source, token, expiresAt: Date.now() + 50 * 60000 };
      return token;
    }
    const saved = this.repo.secret("google:" + id);
    if (!saved) throw new Error("Connect Google for this profile first.");
    const token = JSON.parse(saved) as Token;
    if (token.expiresAt > Date.now() + 60000) return token.access_token;
    if (this.refreshing.has(id)) return this.refreshing.get(id)!;
    const task = (async () => {
      if (!token.refresh_token)
        throw new Error("Google session expired. Reconnect this profile.");
      const next = await this.exchange({
        client_id: this.repo.config().googleClientId,
        refresh_token: token.refresh_token,
        grant_type: "refresh_token",
      });
      this.repo.setSecret(
        "google:" + id,
        JSON.stringify({
          ...token,
          ...next,
          expiresAt: Date.now() + Number(next.expires_in || 3600) * 1000,
        }),
      );
      return String(next.access_token);
    })();
    this.refreshing.set(id, task);
    try {
      return await task;
    } finally {
      this.refreshing.delete(id);
    }
  }
  async disconnect(id: string) {
    const saved = this.repo.secret("google:" + id);
    let revoked = true;
    if (saved) {
      const token = JSON.parse(saved) as Token;
      try {
        const r = await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: token.refresh_token || token.access_token,
          }),
          signal: AbortSignal.timeout(10000),
        });
        revoked = r.ok;
      } catch {
        revoked = false;
      }
    }
    this.repo.removeSecret("google:" + id);
    return revoked;
  }
  async request(
    id: string,
    url: string,
    method = "GET",
    body?: unknown,
    retry = true,
  ) {
    const token = await this.token(id);
    return apiJson(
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
    if (
      !data.driveId &&
      this.repo.hasSecret("google-service-account") &&
      !this.repo.hasSecret("google:" + id)
    )
      throw new Error(
        "Google permits service-account uploads in shared drives. Connect a Google user for this profile to create documents in a My Drive folder; Sheets still use native Google APIs.",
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
