import {
  CareerHttpError,
  retryAfterMillis,
  waitGenerationRetry,
  generationControl,
  isRateLimitError,
  canRetryGeneration,
} from "../../electron/features/career/generationControl";
import { it, expect, vi, afterEach } from "vitest";
import { apiJson } from "../../electron/features/career/poe";
afterEach(() => vi.unstubAllGlobals());
it("logs HTTP timing and byte counts without logging credentials or response content", async () => {
  const messages: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () => new Response(JSON.stringify({ values: [["PRIVATE BODY"]] })),
    ),
  );
  const result = await apiJson(
    "https://sheets.googleapis.com/v4/spreadsheets/example",
    {
      headers: { Authorization: "Bearer PRIVATE TOKEN" },
    },
    0,
    { diagnostic: (message) => messages.push(message) },
  );
  expect(result.values).toEqual([["PRIVATE BODY"]]);
  expect(messages.join("\n")).toContain("sending HTTP request");
  expect(messages.join("\n")).toContain("HTTP 200 headers");
  expect(messages.join("\n")).toContain("response body complete:");
  expect(messages.join("\n")).not.toContain("PRIVATE");
});
it("shows the actual Google disabled-service cause and activation URL without dumping unrelated fields", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message:
              "Google Sheets API is disabled. Enable it at https://console.developers.google.com/apis/api/sheets.googleapis.com/overview?project=123.",
            details: [
              {
                reason: "SERVICE_DISABLED",
                metadata: { private_key: "do-not-display" },
              },
            ],
          },
          access_token: "do-not-display",
        }),
        { status: 403 },
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  let message = "";
  try {
    await apiJson("https://sheets.googleapis.com/v4/spreadsheets/example");
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain("HTTP 403");
  expect(message).toContain("SERVICE_DISABLED");
  expect(message).toContain("overview?project=123");
  expect(message).not.toContain("do-not-display");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("preserves Google permission details and ignores non-JSON error pages", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { message: "The caller does not have permission." },
        }),
        { status: 403 },
      ),
    )
    .mockResolvedValueOnce(
      new Response("<html>Proxy failure</html>", { status: 403 }),
    );
  vi.stubGlobal("fetch", fetcher);
  await expect(
    apiJson("https://sheets.googleapis.com/v4/spreadsheets/example"),
  ).rejects.toThrow("The caller does not have permission.");
  await expect(
    apiJson("https://sheets.googleapis.com/v4/spreadsheets/example"),
  ).rejects.toThrow("Check permissions, credentials or quota.");
});
it("bounds Google error payloads and keeps provider payloads out of unrelated API errors", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: "x".repeat(70000) } }),
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: "private provider body" } }),
          { status: 403 },
        ),
      ),
  );
  await expect(
    apiJson("https://sheets.googleapis.com/v4/spreadsheets/example"),
  ).rejects.toThrow("Check permissions, credentials or quota.");
  await expect(apiJson("https://api.poe.com/v1/models")).rejects.toThrow(
    /^api.poe.com request failed \(HTTP 403\). Check permissions, credentials or quota\.$/,
  );
});

it("forwards model cancellation to the active HTTP request without retrying", async () => {
  const controller = new AbortController();
  const fetcher = vi.fn(
    async (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init!.signal!.addEventListener(
          "abort",
          () => reject(init!.signal!.reason),
          { once: true },
        );
      }),
  );
  vi.stubGlobal("fetch", fetcher);
  const request = apiJson("https://api.poe.com/v1/chat/completions", {
    signal: controller.signal,
  });
  const rejected = expect(request).rejects.toMatchObject({
    name: "AbortError",
  });
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  controller.abort();
  await rejected;
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("passes HTTP 429 and Retry-After to the task retry policy without triggering a stop callback", async () => {
  for (const url of [
    "https://api.poe.com/v1/chat/completions",
    "https://sheets.googleapis.com/v4/spreadsheets/example",
  ]) {
    const controller = new AbortController(),
      onRateLimit = vi.fn();
    const fetcher = vi.fn(
      async () =>
        new Response("{}", { status: 429, headers: { "retry-after": "60" } }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      generationControl.run({ signal: controller.signal, onRateLimit }, () =>
        apiJson(url, {}, 0, { maxRetries: 5 }),
      ),
    ).rejects.toMatchObject({ status: 429, retryAfterMs: 60000 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(onRateLimit).not.toHaveBeenCalled();
  }
});
it("leaves batch retry counts to the queue rather than nesting HTTP retries", async () => {
  const controller = new AbortController(),
    onRateLimit = vi.fn();
  const fetcher = vi.fn(async () => new Response("{}", { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    generationControl.run({ signal: controller.signal, onRateLimit }, () =>
      apiJson("https://api.poe.com/v1/chat/completions"),
    ),
  ).rejects.toMatchObject({ status: 503 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(onRateLimit).not.toHaveBeenCalled();
});

it("recognizes SDK HTTP errors and retries only transient statuses", () => {
  expect(isRateLimitError({ response: { status: 429 } })).toBe(true);
  expect(isRateLimitError({ code: "429" })).toBe(true);
  expect(canRetryGeneration({ response: { status: 503 } })).toBe(true);
  expect(canRetryGeneration({ response: { status: 429 } })).toBe(true);
  expect(canRetryGeneration({ response: { status: 403 } })).toBe(false);
  expect(canRetryGeneration({ status: 400 })).toBe(false);
  expect(canRetryGeneration(new Error("Invalid generation JSON"))).toBe(false);
});

it("cancels a rate-limit retry delay immediately instead of waiting for Retry-After", async () => {
  const controller = new AbortController();
  const pending = waitGenerationRetry(
    new CareerHttpError("HTTP 429", 429, 60000),
    1,
    controller.signal,
  );
  const cancelled = expect(pending).rejects.toThrow("Cancelled by user");
  controller.abort(new Error("Cancelled by user"));
  await cancelled;
});
it("accepts Retry-After HTTP dates and ignores invalid delays", () => {
  const target = new Date(Math.floor(Date.now() / 1000) * 1000 + 60000);
  expect(retryAfterMillis(target.toUTCString())).toBeGreaterThan(58000);
  expect(retryAfterMillis("invalid header")).toBeUndefined();
});
