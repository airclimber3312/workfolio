import { AsyncLocalStorage } from "node:async_hooks";

export class CareerHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "CareerHttpError";
  }
}
function httpStatus(error: unknown): number {
  const e = error as {
    status?: number;
    statusCode?: number;
    response?: { status?: number };
    code?: string | number;
    message?: string;
  };
  if (e?.code === "CAREER_NOT_VALID") return 0;
  return Number(
    e?.status ??
      e?.statusCode ??
      e?.response?.status ??
      (/^\d{3}$/.test(String(e?.code))
        ? e.code
        : /HTTP\s*(\d{3})\b/i.exec(e?.message || "")?.[1]),
  );
}
export const isRateLimitError = (error: unknown) => httpStatus(error) === 429;

// Scope batch policy to its asynchronous request chain, including Google calls.
export const generationControl = new AsyncLocalStorage<{
  onRateLimit?: (error: Error) => void;
  logResponse?: (body: string, httpStatus: number) => Promise<void>;
  signal: AbortSignal;
}>();

/** Only transient HTTP/network failures can succeed without changing inputs. */
export function canRetryGeneration(error: unknown) {
  if ((error as { code?: string })?.code === "CAREER_NOT_VALID") return false;
  if ((error as { code?: string })?.code === "INVALID_MODEL_JSON") return true;
  const status = httpStatus(error);
  if (status) return [408, 425, 429, 500, 502, 503, 504].includes(status);
  const e = error as Error & { code?: string; cause?: { code?: string } };
  return (
    e?.name === "TimeoutError" ||
    [
      "ECONNRESET",
      "ECONNREFUSED",
      "ETIMEDOUT",
      "EAI_AGAIN",
      "ENETUNREACH",
      "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_SOCKET",
    ].includes(e?.code || e?.cause?.code || "") ||
    /fetch failed|network error|socket hang up/i.test(e?.message || "")
  );
}

export class CareerModelOutputError extends Error {
  readonly code = "INVALID_MODEL_JSON";
  constructor(
    message = "The model returned invalid resume JSON. Retry generation.",
  ) {
    super(message);
    this.name = "CareerModelOutputError";
  }
}

export class CareerNotValidError extends Error {
  readonly code = "CAREER_NOT_VALID";
  constructor(
    message = "This job is not appropriate for this profile and prompt.",
  ) {
    super(message);
    this.name = "CareerNotValidError";
  }
}
export const isCareerNotValid = (error: unknown) =>
  (error as { code?: string })?.code === "CAREER_NOT_VALID";
export function requireAiStatus(value: any) {
  if (!value || !["Done", "Not Valid"].includes(value.status))
    throw new CareerModelOutputError(
      "The AI response must include status: Done or Not Valid.",
    );
  const reason = String(
    value.reason || value.error || value.explanation || value.summary || "",
  ).slice(0, 2000);
  if (value.status === "Not Valid")
    throw new CareerNotValidError(reason || undefined);
}

export function retryAfterMillis(value: string | null): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value);
  const millis = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now();
  return Number.isFinite(millis)
    ? Math.max(0, Math.min(2147483647, millis))
    : undefined;
}
export function generationRetryDelay(error: unknown, attempt: number) {
  const hinted = Number((error as { retryAfterMs?: number })?.retryAfterMs);
  return Math.max(
    (isRateLimitError(error) ? 1000 : 200) * 2 ** (attempt - 1),
    Number.isFinite(hinted) ? hinted : 0,
  );
}
export async function waitGenerationDelay(
  milliseconds: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const done = () => {
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const timer = setTimeout(done, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal?.reason);
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}
export function waitGenerationRetry(
  error: unknown,
  attempt: number,
  signal?: AbortSignal,
) {
  return waitGenerationDelay(generationRetryDelay(error, attempt), signal);
}
export async function retryGenerationOperation<T>(
  operation: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      if (signal?.aborted || !canRetryGeneration(error) || attempt === 4)
        throw error;
      await waitGenerationRetry(error, attempt, signal);
    }
  }
}
