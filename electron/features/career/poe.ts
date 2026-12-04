import { profileRequestContext } from "./profileConcurrency";
import {careerModelSelection, noteProvider} from "../../../shared/noteProviders";
import { annualThousandsToDollars } from "../../../shared/careerSalary";
import { parseAiObject } from "./aiJson";
import { aiRequestSettings, selectedAiInputs, buildCareerAIMessages } from "../../../shared/careerAIRequest";
import {
  salaryJson,
  resumeJsonContract,
} from "../../../shared/careerJson";
import {
  retryAfterMillis,
  requireAiStatus,
  isCareerNotValid,
  CareerHttpError,
  CareerModelOutputError,
  CareerNotValidError,
  generationControl,
  canRetryGeneration,
} from "./generationControl";
import {
  generatedSchema,
  salaryEstimateSchema,
  type CareerProfile,
  type CareerApplication,
  type GeneratedCareer,
} from "../../../shared/career";

const completionEndpoints = {
  poe: "https://api.poe.com/v1/chat/completions",
  openai: "https://api.openai.com/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  claude: "https://api.anthropic.com/v1/messages",
  local: "http://127.0.0.1:11434/api/chat",
};

async function googleErrorDetail(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 65536) {
        await reader.cancel();
        return "";
      }
      chunks.push(value);
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const message =
      typeof payload.error?.message === "string"
        ? payload.error.message
            .replace(/[\x00-\x1f\x7f]/g, " ")
            .slice(0, 2000)
            .trim()
        : "";
    if (!message) return "";
    const reasons = Array.isArray(payload.error?.details)
      ? payload.error.details
          .map((detail: any) => detail?.reason)
          .filter(
            (reason: unknown) =>
              typeof reason === "string" && /^[A-Z_]{1,80}$/.test(reason),
          )
      : [];
    return (
      message +
      (reasons.length ? " [" + [...new Set(reasons)].join(", ") + "]" : "")
    );
  } catch {
    return "";
  } finally {
    reader.releaseLock();
  }
}

export async function apiJson(
  url: string,
  init: RequestInit = {},
  attempt = 0,
  options: {
    onRateLimit?: (retryAfterMs?: number) => void;
    beforeAttempt?: () => Promise<void>;
    maxRetries?: number;
    maxResponseBytes?: number;
    timeoutMs?: number;
    diagnostic?: (message: string) => void;
  } = {},
): Promise<any> {
  const control = generationControl.getStore();
  const diagnostic = (message: string) => {
    try {
      options.diagnostic?.(message);
    } catch {
      /* Diagnostics cannot alter requests. */
    }
  };
  const logReply = async (text: string, status: number) => {
    if (
      !Object.values(completionEndpoints).includes(url) ||
      !control?.logResponse
    )
      return;
    const token = new Headers(init.headers)
      .get("authorization")
      ?.replace(/^Bearer\s+/i, "") || new Headers(init.headers).get("x-api-key");
    if (token && token.length >= 8) text = text.split(token).join("[redacted]");
    await control.logResponse(text, status).catch(() => {});
  };

  control?.signal.throwIfAborted();
  diagnostic(`attempt ${attempt + 1}: waiting for request permit`);
  await options.beforeAttempt?.();
  control?.signal.throwIfAborted();
  const sent = performance.now();
  diagnostic(`attempt ${attempt + 1}: sending HTTP request`);
  const response = await fetch(url, {
    ...init,
    signal: init.signal
      ? AbortSignal.any([
          init.signal,
          AbortSignal.timeout(options.timeoutMs || 120000),
        ])
      : AbortSignal.timeout(options.timeoutMs || 120000),
  });
  diagnostic(
    `attempt ${attempt + 1}: HTTP ${response.status} headers after ${Math.round(performance.now() - sent)} ms`,
  );
  if (response.status === 429) {
    const retryAfter = retryAfterMillis(response.headers.get("retry-after"));
    profileRequestContext.getStore()?.rateLimited(retryAfter);
    options.onRateLimit?.(retryAfter);
  }
  if (
    (response.status === 429 || response.status >= 500) &&
    attempt < (control ? 0 : (options.maxRetries ?? 2))
  ) {
    const fallbackSeconds = Math.min(
      options.maxRetries === 5 ? 64 : 8,
      Math.max(
        1,
        Number(response.headers.get("retry-after")) ||
          (response.status === 429 && options.maxRetries === 5
            ? 60
            : 2 ** attempt),
      ),
    );
    const retryMs =
      retryAfterMillis(response.headers.get("retry-after")) ??
      fallbackSeconds * 1000;
    diagnostic(
      `attempt ${attempt + 1}: HTTP ${response.status}; retrying in ${retryMs} ms`,
    );
    await response.body?.cancel();
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        init.signal?.removeEventListener("abort", abort);
        resolve();
      };
      const timer = setTimeout(done, retryMs);
      const abort = () => {
        clearTimeout(timer);
        reject(init.signal?.reason || new Error("Cancelled"));
      };
      if (init.signal?.aborted) abort();
      else init.signal?.addEventListener("abort", abort, { once: true });
    });
    return apiJson(url, init, attempt + 1, options);
  }
  if (!response.ok) {
    if (
      Object.values(completionEndpoints).includes(url) &&
      control?.logResponse
    )
      await logReply(await response.clone().text(), response.status);
    const hostname = new URL(url).hostname;
    const detail =
      hostname === "sheets.googleapis.com" || hostname === "www.googleapis.com"
        ? await googleErrorDetail(response)
        : "";
    if (!detail) await response.body?.cancel();
    throw new CareerHttpError(
      hostname +
        " request failed (HTTP " +
        response.status +
        ")" +
        (detail ? ": " + detail : ". Check permissions, credentials or quota."),
      response.status,
      retryAfterMillis(response.headers.get("retry-after")),
    );
  }
  const reader = response.body?.getReader();
  if (!reader) return {};
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > (options.maxResponseBytes || 10_000_000)) {
      diagnostic(
        `response too large: received ${size} bytes; limit ${options.maxResponseBytes || 10_000_000} bytes`,
      );
      await reader.cancel();
      throw new Error(
        "API response exceeds " +
          (options.maxResponseBytes || 10_000_000) / 1000000 +
          " MB.",
      );
    }
    parts.push(value);
  }
  const raw = Buffer.concat(parts);
  diagnostic(
    `response body complete: ${size} bytes; ${Math.round(performance.now() - sent)} ms since send`,
  );
  const text = raw.toString("utf8");
  await logReply(text, response.status);
  return raw.length ? JSON.parse(text) : {};
}
/** Explicit allowlist: identity numbers, passwords, demographics, address history and references never leave the device. */
export function professionalData(p: CareerProfile) {
  return {
    name: p.preferredName || p.name,
    email: p.email,
    phone: p.phone,
    city: p.city,
    state: p.state,
    linkedin: p.linkedin,
    github: p.github,
    summary: p.summary,
    experience: p.experience,
    employment: p.employment,
    educationRecords: p.educationRecords,
    education: p.education,
    skills: p.skills,
  };
}
export async function poeModels(key: string) {
  if (!key) throw new Error("Save your Poe API key first.");
  const r = await apiJson("https://api.poe.com/v1/models", {
    headers: { Authorization: "Bearer " + key },
  });
  return (r.data || [])
    .map((m: any) => String(m.id))
    .slice(0, 2000) as string[];
}
export async function textCompletion(key:string, model:string, messages:{role:string;content:string}[], maxTokens:number, temperature?:number, signal?:AbortSignal, json=false) {
  if(!model)throw new Error("Select a text model first.");
  const selection=careerModelSelection(model),provider=noteProvider(selection);
  const name=selection.slice(selection.indexOf(":")+1);
  if(provider!=="local"&&!key)throw new Error("Save the "+provider+" API key in Settings > AI.");
  const headers:Record<string,string>={"Content-Type":"application/json"};
  if(provider==="claude")Object.assign(headers,{"x-api-key":key,"anthropic-version":"2023-06-01"});
  else if(provider!=="local")headers.Authorization="Bearer "+key;
  const tuning=temperature===undefined?{}:{temperature};
  let payload;
  if(provider==="local")payload={model:name,messages,stream:false,...(json?{format:"json"}:{}),options:{num_predict:maxTokens,...tuning}};
  else if(provider==="claude")payload={
    model:name,max_tokens:maxTokens,system:messages.filter(message=>message.role==="system").map(message=>message.content).join("\n\n"),
    messages:messages.filter(message=>message.role!=="system"),...tuning,
  };
  else payload={model:name,messages,stream:false,...(provider==="openai"?{max_completion_tokens:maxTokens}:{max_tokens:maxTokens}),
    ...(provider==="openai"&&/^(o[1-9]|gpt-5)/i.test(name)?{}:tuning)};
  const response=await apiJson(completionEndpoints[provider],{method:"POST",headers,body:JSON.stringify(payload),redirect:"error",signal});
  if(provider==="claude")return {content:(response.content||[]).filter((part:any)=>part.type==="text").map((part:any)=>part.text).join("\n"),truncated:response.stop_reason==="max_tokens"};
  if(provider==="local")return {content:response.message?.content,truncated:response.done_reason==="length"};
  return {content:response.choices?.[0]?.message?.content,truncated:response.choices?.[0]?.finish_reason==="length"};
}

export async function generateSalary(
  key: string,
  model: string,
  p: CareerProfile,
  a: CareerApplication,
  signal?: AbortSignal,
) {
  if (!a.description.trim() && (!p.aiRequests || aiRequestSettings(p).salary.inputs.includes("job.description")))
    throw new Error(
      "Job description could not be retrieved. Paste the posting text and retry.",
    );
  const input=selectedAiInputs(p,a,"salary"),settings=aiRequestSettings(p).salary;

  const {content,truncated}=await textCompletion(key, model, buildCareerAIMessages(p, "salary", input), settings.maxTokens??1200, settings.temperature??0, signal, true);
  let raw: any;
  try {
    if (truncated)
      throw new Error("Truncated salary response");
    raw = parseAiObject(content);
  } catch {
    throw new CareerModelOutputError(
      "The model returned invalid salary JSON. Retry generation.",
    );
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new CareerModelOutputError(
      "The model returned invalid salary JSON. Retry generation.",
    );
  requireAiStatus(raw);
  raw = raw.data;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new CareerModelOutputError("Salary JSON must contain a data object.");
  const currencyAliases:Record<string,string>={"$":"USD","US$":"USD","EUR":"EUR","ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬":"EUR","Ãƒâ€šÃ‚Â£":"GBP","CA$":"CAD","C$":"CAD","A$":"AUD"};
  const currencyValue=String(raw.currency||"").trim().toUpperCase();
  const currency=currencyAliases[currencyValue]||currencyValue;
  if(!/^[A-Z]{3}$/.test(currency))throw new CareerModelOutputError("Salary currency must be a supported currency symbol or three-letter ISO code.");
  const currencies=p.salaryCurrencies??["USD"];
  if (
    typeof raw.currency === "string" &&
    raw.currency.trim() &&
    currencies.length && !currencies.includes(currency)
  )
    throw new CareerNotValidError(
      "The applicable job salary uses " +
        raw.currency +
        "; this profile accepts "+currencies.join(", ")+".",
    );
  if (Object.keys(raw).some((key) => !Object.hasOwn(salaryJson.data, key)))
    throw new CareerModelOutputError(
      "Salary data keys must match the camelCase response contract.",
    );
  for (const [key, example] of Object.entries(salaryJson.data))
    if (typeof raw[key] !== typeof example)
      throw new CareerModelOutputError(
        "Missing or invalid salary field: data." + key,
      );
  const estimated = raw.isEstimated === true || raw.found === false;
  try {
    return salaryEstimateSchema.parse(
      raw.minAnnualK !== undefined
        ? {
            ...(currency!=="USD"||p.salaryCurrencies!==undefined?{currency}:{}),
            min: annualThousandsToDollars(raw.minAnnualK),
            max: annualThousandsToDollars(raw.maxAnnualK),
            period: "Annual",
            source: estimated ? "AI estimate" : "Job description",
            explanation: String(
              raw.explanation ||
                (estimated
                  ? "AI estimate; not verified against live market data."
                  : "Extracted from job description; annualized using the supplied salary rules."),
            ),
          }
        : raw,
    );
  } catch {
    throw new CareerModelOutputError(
      "The model returned invalid salary JSON. Retry generation.",
    );
  }
}
export function normalizeCareerResponse(value: any, p: CareerProfile) {
  if (typeof value?.summary === "string" && /^FAILED:/i.test(value.summary))
    throw new Error(value.summary.slice(0, 500));
  if (value?.tech_stack && value?.cover_letter && !value.experience) {
    const list = (v: unknown): string[] =>
      Array.isArray(v)
        ? v.map(String)
        : typeof v === "string"
          ? v
              .split(/\n+/)
              .map((s) => s.replace(/^[-*ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¢]\s*/, ""))
              .filter(Boolean)
          : [];
    return {
      ...value,
      legacySections: Object.fromEntries(
        Object.entries(value)
          .filter(
            ([key, items]) =>
              key !== "tech_stack" &&
              /^[a-z][a-z0-9_]*$/.test(key) &&
              Array.isArray(items),
          )
          .map(([key, items]) => [key, list(items)]),
      ),
      skills: list(value.tech_stack),
      experience: p.employment.map((source, i) => ({
        experienceId: source.id,
        company: source.company,
        role: source.role,
        dates: source.dates,
        projectName:
          source.projectName || value["project_name_" + (i + 1)] || "",
        bullets: list(
          value["company_experience_" + (i + 1)] ||
            (() => {
              const project = (source.projectName || "")
                .toLowerCase()
                .replace(/[^a-z0-9]/g, "");
              if (!project) return [];
              const key = Object.keys(value).find(
                (k) =>
                  !/_tech_stack$/.test(k) &&
                  Array.isArray(value[k]) &&
                  k
                    .toLowerCase()
                    .replace(/[^a-z0-9]/g, "")
                    .endsWith(project),
              );
              return key ? value[key] : [];
            })(),
        ),
      })),
      education: p.educationRecords.map((e) =>
        [e.school, e.degree, e.discipline, e.dates].filter(Boolean).join(", "),
      ),
      coverLetter: value.cover_letter,
      score: value.score || 0,
      strengths: value.strengths || [],
      gaps: value.gaps || [
        "This legacy response did not provide a resume score.",
      ],
    };
  }
  return value;
}
export async function generateCareer(
  key: string,
  model: string,
  p: CareerProfile,
  a: CareerApplication,
  signal?: AbortSignal,
  templates?: { resume?: string; cover?: string },
): Promise<GeneratedCareer> {
  if (!templates?.resume?.trim() || !templates?.cover?.trim())
    throw new Error(
      "Import and select this profile's resume and cover letter HTML templates before generating.",
    );
  const contract = resumeJsonContract(templates.resume, templates.cover, p);
  const input=selectedAiInputs(p,a,"documents"),settings=aiRequestSettings(p).documents;
  const {content,truncated}=await textCompletion(key, model, buildCareerAIMessages(p, "documents", input, templates), settings.maxTokens??7000, settings.temperature, signal, true);
  if (typeof content !== "string") throw new CareerModelOutputError();
  try {
    if (truncated)
      throw new CareerModelOutputError(
        "The resume response was truncated. Retry generation.",
      );
    const raw = parseAiObject(content);
    requireAiStatus(raw);
    if (!raw.data || typeof raw.data !== "object" || Array.isArray(raw.data))
      throw new CareerModelOutputError(
        "The model must return content inside a data object.",
      );
    const actual = Object.keys(raw.data);
    if (actual.some((key) => !contract.fields.includes(key)))
      throw new CareerModelOutputError(
        "The model returned data keys that are not requested by this profile's templates.",
      );
    for (const key of contract.fields) {
      const value = raw.data[key];
      if (contract.arrayFields.includes(key) ? !Array.isArray(value) || value.length > 200 || value.some((item: unknown) => typeof item !== "string" || !item.trim()) : typeof value !== "string" || !value.trim())
        throw new CareerModelOutputError(
          "Missing or invalid template field: data." + key,
        );
    }
    return generatedSchema.parse({ status: raw.status, data: raw.data });
  } catch (error) {
    if (
      isCareerNotValid(error) ||
      canRetryGeneration(error) ||
      signal?.aborted ||
      error instanceof CareerHttpError
    )
      throw error;
    throw new CareerModelOutputError();
  }
}
