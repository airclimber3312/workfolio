import fs from "node:fs/promises";
import path from "node:path";
import type { CareerRepository } from "./repository";

/** Opt-in logging of provider replies only: request bodies, keys and headers are never included. */
export function careerResponseLogger(
  repo: CareerRepository,
  emit: (message: string) => void | Promise<void>,
) {
  let writes = Promise.resolve();
  return async (
    profileId: string,
    jobId: string,
    kind: string,
    attempt: number,
    body: string,
    httpStatus: number,
  ) => {
    try {
      if (
        !(repo.db.settings() as { logAiResponses?: boolean } | undefined)
          ?.logAiResponses
      )
        return;
      const profile = repo.profile(profileId),
        job = repo.application(profileId, jobId, true);
      const metadata = {
        time: new Date().toISOString(),
        profile: profile.preferredName || profile.name,
        job: job.title,
        company: job.company,
        kind,
        attempt,
        httpStatus,
      };
      let response: unknown = body;
      try {
        response = JSON.parse(body);
      } catch {
        /* Preserve malformed provider replies verbatim. */
      }
      const folder = path.join(repo.db.root, "logs"),
        entry = JSON.stringify({ ...metadata, response }) + "\n";
      writes = writes
        .catch(() => {})
        .then(async () => {
          await fs.mkdir(folder, { recursive: true });
          await fs.appendFile(
            path.join(folder, "ai-responses.jsonl"),
            entry,
            "utf8",
          );
        });
      await writes;
      const header =
        "AI response / " +
        metadata.profile +
        " / " +
        metadata.company +
        " / " +
        metadata.job +
        " / " +
        kind +
        " / attempt " +
        attempt +
        " / HTTP " +
        httpStatus;
      const text =
        typeof response === "string"
          ? response
          : JSON.stringify(response, null, 2);
      for (let start = 0, part = 1; start < Math.max(1, text.length); part++) {
        let end = Math.min(text.length, start + 20000);
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
        await emit(
          header +
            (text.length > 20000 ? " / part " + part : "") +
            "\n" +
            text.slice(start, end),
        );
        if (end === text.length) break;
        start = end;
      }
    } catch {
      /* Diagnostic logging must never fail or retry a generation operation. */
    }
  };
}
