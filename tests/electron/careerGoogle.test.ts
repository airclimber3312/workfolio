import { it, expect, vi, afterEach } from "vitest";
vi.mock("electron", () => ({ safeStorage: {} }));
vi.mock("../../electron/features/career/serviceAccount", () => ({
  serviceAccessToken: vi.fn(),
}));
import { GoogleSheetsQuota } from "../../electron/features/career/sheetsQuota";
import { CareerGoogle } from "../../electron/features/career/google";
import { serviceAccessToken } from "../../electron/features/career/serviceAccount";
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(serviceAccessToken).mockReset();
});
it("uploads PDFs to the configured folder with service-account authorization without retrying ambiguous creates", async () => {
  const repo = {
    profile: () => ({ driveFolderId: "shared-folder" }),
    hasSecret: () => true,
    secret: () => '{"key":"fixture"}',
  };
  vi.mocked(serviceAccessToken).mockResolvedValue("test-access");
  const fetcher = vi.fn(
    async (_url, _options) =>
      new Response(JSON.stringify({ id: "app-created-file" })),
  );
  vi.stubGlobal("fetch", fetcher);
  const google = new CareerGoogle(repo as any),
    file = await google.uploadPdf(
      "profile",
      "resume.pdf",
      Buffer.from("%PDF test"),
    );
  expect(file.url).toBe(
    "https://drive.google.com/file/d/app-created-file/view",
  );
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    method: "POST",
    headers: { Authorization: "Bearer test-access" },
  });
  const body = Buffer.from(fetcher.mock.calls[0][1].body).toString();
  expect(body).toContain("%PDF test");
  expect(body).toContain('"parents":["shared-folder"]');
  fetcher.mockImplementation(async () => new Response("{}", { status: 503 }));
  await expect(
    google.uploadPdf("profile", "resume.pdf", Buffer.from("%PDF test")),
  ).rejects.toThrow("HTTP 503");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("shares the service-account token across profiles, reloads replaced keys, and never uses legacy user sessions", async () => {
  const secrets = new Map([
    ["google-service-account", "first-key"],
    ["google:profile", "legacy-user-session"],
  ]);
  const repo = {
    profile: () => ({}),
    hasSecret: (key: string) => secrets.has(key),
    secret: (key: string) => secrets.get(key) || "",
  };
  vi.mocked(serviceAccessToken).mockImplementation(
    async (source) => "token:" + source,
  );
  const google = new CareerGoogle(repo as any);
  expect(google.connected("profile")).toBe(true);
  expect(
    await Promise.all([google.token("profile"), google.token("another")]),
  ).toEqual(["token:first-key", "token:first-key"]);
  expect(serviceAccessToken).toHaveBeenCalledTimes(1);
  secrets.set("google-service-account", "replacement-key");
  expect(await google.token("profile")).toBe("token:replacement-key");
  expect(serviceAccessToken).toHaveBeenCalledTimes(2);
  secrets.delete("google-service-account");
  expect(google.connected("profile")).toBe(false);
  await expect(google.token("profile")).rejects.toThrow(
    "service-account JSON key",
  );
  expect(serviceAccessToken).toHaveBeenCalledTimes(2);
});
it("checks the configured folder permissions without asking for Google-user authorization", async () => {
  const google = new CareerGoogle({
      profile: () => ({ driveFolderId: "folder" }),
    } as any),
    request = vi.spyOn(google, "request").mockResolvedValue({
      mimeType: "application/vnd.google-apps.folder",
      capabilities: { canAddChildren: true },
    });
  await expect(google.validateFolder("profile")).resolves.toMatchObject({
    capabilities: { canAddChildren: true },
  });
  request.mockResolvedValue({
    mimeType: "application/vnd.google-apps.folder",
    capabilities: { canAddChildren: false },
  });
  await expect(google.validateFolder("profile")).rejects.toThrow(
    "not editable",
  );
});

it("paces every Sheets retry through the shared quota and backs off after a 429", async () => {
  const messages: string[] = [];
  vi.useFakeTimers();
  vi.mocked(serviceAccessToken).mockResolvedValue("fixture-token");
  const take = vi
      .spyOn(GoogleSheetsQuota.prototype, "take")
      .mockResolvedValue(undefined),
    fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ sheets: [] })));
  vi.stubGlobal("fetch", fetcher);
  const google = new CareerGoogle(
      {
        profile: () => ({}),
        secret: () => "fixture-key",
        hasSecret: () => true,
      } as any,
      (message) => messages.push(message),
    ),
    pending = google.request(
      "profile",
      "https://sheets.googleapis.com/v4/spreadsheets/example",
    );
  await vi.advanceTimersByTimeAsync(59999);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toEqual({ sheets: [] });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(take.mock.calls).toEqual([
    ["read", undefined, expect.any(Function)],
    ["read", undefined, expect.any(Function)],
  ]);
  expect(messages.join("\n")).toContain("HTTP 429; retrying in 60000 ms");
  expect(messages.join("\n")).toContain("attempt 2: sending HTTP request");
  expect(messages.join("\n")).not.toContain("fixture-token");
});

it("finds synced PDFs by exact folder hierarchy and matching content without uploading", async () => {
  const google = new CareerGoogle({
    profile: () => ({ driveFolderId: "root" }),
  } as any);
  const { createHash } = await import("node:crypto");
  const bytes = Buffer.from("%PDF-synced");
  const request = vi.spyOn(google, "request");
  request
    .mockResolvedValueOnce({ files: [{ id: "profile" }] })
    .mockResolvedValueOnce({ files: [{ id: "date" }] })
    .mockResolvedValueOnce({ files: [{ id: "company" }] })
    .mockResolvedValueOnce({
      files: [
        {
          id: "pdf",
          md5Checksum: createHash("md5").update(bytes).digest("hex"),
        },
      ],
    });
  await expect(
    google.findSyncedPdf(
      "p",
      ["Aaron Lew", "2026_10_23", "Acentra Health"],
      "AaroncResume",
      bytes,
    ),
  ).resolves.toEqual({
    id: "pdf",
    url: "https://drive.google.com/file/d/pdf/view",
  });
  expect(request).toHaveBeenCalledTimes(4);
  const query = new URL(request.mock.calls[3][1]).searchParams.get("q");
  expect(query).toContain("'company' in parents");
  expect(query).toContain("name = 'AaroncResume.pdf'");
  expect(request.mock.calls.every((call) => !call[2])).toBe(true);
});
it("waits for the new PDF content rather than linking a stale file and supports cancellation", async () => {
  const google = new CareerGoogle({
    profile: () => ({ driveFolderId: "root" }),
  } as any);
  vi.spyOn(google, "request").mockResolvedValue({
    files: [{ id: "old", md5Checksum: "stale" }],
  });
  await expect(
    google.findSyncedPdf("p", [], "Resume", Buffer.from("new"), undefined, 0),
  ).rejects.toThrow("not synced it yet");
  const controller = new AbortController();
  controller.abort();
  await expect(
    google.findSyncedPdf(
      "p",
      [],
      "Resume",
      Buffer.from("new"),
      controller.signal,
    ),
  ).rejects.toThrow();
});
it("rejects ambiguous duplicate Drive names instead of linking a different file", async () => {
  const google = new CareerGoogle({
    profile: () => ({ driveFolderId: "root" }),
  } as any);
  vi.spyOn(google, "request").mockResolvedValue({
    files: [{ id: "one" }, { id: "two" }],
  });
  await expect(
    google.findSyncedPdf("p", ["Company"], "Resume", Buffer.from("new")),
  ).rejects.toThrow("Multiple Google Drive items");
});

it("polls only the unresolved file after its synced folders are found", async () => {
  vi.useFakeTimers();
  const { createHash } = await import("node:crypto");
  const bytes = Buffer.from("new-content");
  const google = new CareerGoogle({
    profile: () => ({ driveFolderId: "root" }),
  } as any);
  const request = vi
    .spyOn(google, "request")
    .mockResolvedValueOnce({ files: [{ id: "company" }] })
    .mockResolvedValueOnce({ files: [{ id: "pdf", md5Checksum: "old" }] })
    .mockResolvedValueOnce({
      files: [
        {
          id: "pdf",
          md5Checksum: createHash("md5").update(bytes).digest("hex"),
        },
      ],
    });
  const result = google.findSyncedPdf("p", ["Company"], "Resume", bytes);
  await vi.advanceTimersByTimeAsync(3000);
  await expect(result).resolves.toMatchObject({ id: "pdf" });
  expect(request).toHaveBeenCalledTimes(3);
  expect(new URL(request.mock.calls[2][1]).searchParams.get("q")).toContain(
    "'company' in parents",
  );
});

it("resolves and caches independently assigned service accounts", async () => {
  const secrets=new Map([["google-service-account","default"],["google-service-account:other@example.com","other"]]);
  const google=new CareerGoogle({
    profile:(id:string)=>({googleServiceAccount:id==="pinned"?"other@example.com":""}),
    hasSecret:(name:string)=>secrets.has(name),
    secret:(name:string)=>secrets.get(name)||"",
  } as any);
  vi.mocked(serviceAccessToken).mockImplementation(async source=>"token:"+source);
  expect(await Promise.all([google.token("default"),google.token("pinned"),google.token("pinned")])).toEqual(["token:default","token:other","token:other"]);
  expect(serviceAccessToken).toHaveBeenCalledTimes(2);
  expect(await google.token("default")).toBe("token:default");
  expect(serviceAccessToken).toHaveBeenCalledTimes(2);
  secrets.delete("google-service-account:other@example.com");
  expect(google.connected("pinned")).toBe(false);
  await expect(google.token("pinned")).rejects.toThrow("service-account JSON key");
});

it("shares the read budget by authenticated account across default and pinned profiles", async () => {
  const google = new CareerGoogle({
    profile: (id: string) => ({ googleServiceAccount: id === "default" ? "" : id }),
    secret: (key: string) => JSON.stringify({ client_email: key.endsWith(":b") ? "b" : "a", private_key_id: key }),
  } as any);
  vi.mocked(serviceAccessToken).mockResolvedValue("test");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  const permits = vi.spyOn(GoogleSheetsQuota.prototype, "take").mockResolvedValue();
  for (const id of ["default", "a", "b"]) await google.request(id, "https://sheets.googleapis.com/v4/spreadsheets/example");
  expect(permits.mock.contexts[0]).toBe(permits.mock.contexts[1]);
  expect(permits.mock.contexts[0]).not.toBe(permits.mock.contexts[2]);
});
