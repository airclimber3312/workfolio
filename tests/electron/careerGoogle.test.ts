import { it, expect, vi, afterEach } from "vitest";
import { createHash } from "node:crypto";
const browser = vi.hoisted(() => ({ openExternal: vi.fn() }));
vi.mock("electron", () => ({ shell: browser, safeStorage: {} }));
import { CareerGoogle } from "../../electron/features/career/google";

afterEach(() => {
  vi.unstubAllGlobals();
  browser.openExternal.mockReset();
});
it("uploads PDFs with Google authorization and does not retry an ambiguous failed create", async () => {
  const token = JSON.stringify({
      access_token: "test-access",
      expiresAt: Date.now() + 3600000,
    }),
    repo = { profile: () => ({}), secret: () => token },
    fetcher = vi.fn(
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
  expect(Buffer.from(fetcher.mock.calls[0][1].body).toString()).toContain(
    "%PDF test",
  );
  fetcher.mockImplementation(async () => new Response("{}", { status: 503 }));
  await expect(
    google.uploadPdf("profile", "resume.pdf", Buffer.from("%PDF test")),
  ).rejects.toThrow("HTTP 503");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("uses a loopback-only callback, rejects wrong state, verifies PKCE and keeps per-profile refresh credentials in main", async () => {
  const realFetch = global.fetch,
    stored = new Map<string, string>(),
    profileId = "00000000-0000-4000-8000-000000000001";
  let authorization: URL | undefined,
    exchanges = 0;
  const repo = {
    profile: () => ({ id: profileId }),
    config: () => ({ googleClientId: "test.apps.googleusercontent.com" }),
    secret: (key: string) => stored.get(key) || "",
    setSecret: (key: string, value: string) => stored.set(key, value),
    hasSecret: (key: string) => stored.has(key),
    removeSecret: (key: string) => stored.delete(key),
  };
  browser.openExternal.mockImplementation(async (raw: string) => {
    authorization = new URL(raw);
    const redirect = new URL(authorization.searchParams.get("redirect_uri")!);
    expect(redirect.hostname).toBe("127.0.0.1");
    expect(authorization.searchParams.get("code_challenge_method")).toBe(
      "S256",
    );
    const bad = new URL(redirect);
    bad.searchParams.set("state", "wrong");
    bad.searchParams.set("code", "rejected");
    expect((await realFetch(bad)).status).toBe(400);
    const valid = new URL(redirect);
    valid.searchParams.set("state", authorization.searchParams.get("state")!);
    valid.searchParams.set("code", "test-code");
    expect((await realFetch(valid)).status).toBe(200);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      expect(url).toBe("https://oauth2.googleapis.com/token");
      exchanges++;
      const body = options.body as URLSearchParams;
      if (body.get("grant_type") === "authorization_code") {
        expect(body.get("code")).toBe("test-code");
        expect(
          createHash("sha256")
            .update(body.get("code_verifier")!)
            .digest("base64url"),
        ).toBe(authorization!.searchParams.get("code_challenge"));
        return new Response(
          JSON.stringify({
            access_token: "test-access",
            refresh_token: "test-refresh",
            expires_in: 3600,
          }),
        );
      }
      expect(body.get("refresh_token")).toBe("test-refresh");
      return new Response(
        JSON.stringify({ access_token: "refreshed", expires_in: 3600 }),
      );
    }),
  );
  const google = new CareerGoogle(repo as any);
  await google.connect(profileId);
  expect(google.connected(profileId)).toBe(true);
  expect(await google.token(profileId)).toBe("test-access");
  expect(exchanges).toBe(1);
  const saved = JSON.parse(stored.get("google:" + profileId)!);
  stored.set("google:" + profileId, JSON.stringify({ ...saved, expiresAt: 0 }));
  expect(
    await Promise.all([google.token(profileId), google.token(profileId)]),
  ).toEqual(["refreshed", "refreshed"]);
  expect(exchanges).toBe(2);
  expect(JSON.parse(stored.get("google:" + profileId)!).refresh_token).toBe(
    "test-refresh",
  );
});

it("requires a shared drive for service-account uploads and accepts per-profile user authorization for My Drive", async () => {
  const secrets = new Set(["google-service-account"]),
    repo = {
      profile: () => ({ driveFolderId: "folder" }),
      hasSecret: (key: string) => secrets.has(key),
    };
  const google = new CareerGoogle(repo as any),
    request = vi
      .spyOn(google, "request")
      .mockResolvedValue({
        mimeType: "application/vnd.google-apps.folder",
        capabilities: { canAddChildren: true },
      });
  await expect(google.validateFolder("profile")).rejects.toThrow(
    "shared drives",
  );
  secrets.add("google:profile");
  await expect(google.validateFolder("profile")).resolves.toMatchObject({
    capabilities: { canAddChildren: true },
  });
  secrets.delete("google:profile");
  request.mockResolvedValue({
    mimeType: "application/vnd.google-apps.folder",
    driveId: "shared",
    capabilities: { canAddChildren: true },
  });
  await expect(google.validateFolder("profile")).resolves.toMatchObject({
    driveId: "shared",
  });
  request.mockResolvedValue({
    mimeType: "application/vnd.google-apps.folder",
    capabilities: { canAddChildren: false },
  });
  await expect(google.validateFolder("profile")).rejects.toThrow(
    "not editable",
  );
});
