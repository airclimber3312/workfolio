import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export async function validateOutputFolder(folder: string) {
  if (!folder || !path.isAbsolute(folder))
    throw new Error(
      "Select a local output folder in Edit connection before generating documents.",
    );
  const stat = await fs.stat(folder);
  if (!stat.isDirectory())
    throw new Error("The output location must be a local folder.");
  await fs.access(folder, fs.constants.W_OK);
}
export async function saveGeneratedPdf(
  folder: string,
  name: string,
  bytes: Buffer,
) {
  return saveGeneratedFile(folder, name, bytes, "pdf");
}
async function saveGeneratedFile(
  folder: string,
  name: string,
  bytes: Buffer,
  extension: "pdf" | "html",
) {
  await validateOutputFolder(folder);
  const safe = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 180);
  const target = path.join(folder, safe + "." + extension),
    temporary = path.join(folder, ".workfolio-" + randomUUID() + ".tmp");
  try {
    await fs.writeFile(temporary, bytes, { flag: "wx" });
    await fs.rename(temporary, target);
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
  return target;
}

function folderPart(value: string) {
  const clean = value
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 120);
  if (!clean || clean === "." || clean === "..") return "Unknown";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean)
    ? "_" + clean
    : clean;
}
export function profilePdfLocation(
  profile: { name: string; preferredName: string },
  job: { date: string; company: string },
  kind: "resume" | "cover",
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(job.date))
    throw new Error("The job needs a valid date before saving documents.");
  const firstName = (profile.preferredName || profile.name)
    .trim()
    .split(/\s+/)[0];
  const identifier = Array.from(job.company.trim())[1]?.toLowerCase() || "";
  return {
    folders: [
      folderPart(profile.name),
      job.date.replace(/-/g, "_"),
      folderPart(job.company),
    ],
    name: folderPart(
      firstName + identifier + (kind === "resume" ? "Resume" : "CoverLetter"),
    ),
  };
}
export async function saveProfilePdf(
  root: string,
  profile: { name: string; preferredName: string },
  job: { date: string; company: string },
  kind: "resume" | "cover",
  bytes: Buffer,
) {
  await validateOutputFolder(root);
  const location = profilePdfLocation(profile, job, kind);
  const folder = path.join(root, ...location.folders);
  await fs.mkdir(folder, { recursive: true });
  return saveGeneratedPdf(folder, location.name, bytes);
}

export async function saveProfileHtml(
  root: string,
  profile: { name: string; preferredName: string },
  job: { date: string; company: string },
  kind: "resume" | "cover",
  html: string,
) {
  await validateOutputFolder(root);
  const location = profilePdfLocation(profile, job, kind);
  const folder = path.join(root, ...location.folders);
  await fs.mkdir(folder, { recursive: true });
  return saveGeneratedFile(
    folder,
    location.name,
    Buffer.from(html, "utf8"),
    "html",
  );
}
