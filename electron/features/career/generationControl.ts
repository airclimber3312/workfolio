import { AsyncLocalStorage } from "node:async_hooks";

export class CareerHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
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
  onRateLimit: (error: Error) => void;
  signal: AbortSignal;
}>();

/** Only transient HTTP/network failures can succeed without changing inputs. */
export function canRetryGeneration(error: unknown) {
  if ((error as { code?: string })?.code === "INVALID_MODEL_JSON") return true;
  const status = httpStatus(error);
  if (status) return [408, 425, 500, 502, 503, 504].includes(status);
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
