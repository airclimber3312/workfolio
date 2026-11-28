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

export function generatedPathKey(file: string) {
  const normalized = path.normalize(file);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

async function removeDriveFolderMetadata(folder: string) {
  const [entry, ...others] = await fs.readdir(folder, { withFileTypes: true });
  if (others.length || !entry?.isFile() || entry.name.toLowerCase() !== "desktop.ini")
    return false;
  const file = path.join(folder, entry.name);
  if ((await fs.lstat(file)).size > 4096) return false;
  const bytes = await fs.readFile(file);
  const text = bytes.toString(bytes[0] === 0xff || bytes[1] === 0 ? "utf16le" : "utf8")
    .replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trimEnd();
  const driveIcon = /^\[\.ShellClassInfo\]\nConfirmFileOp=0\nIconResource=[A-Z]:\\[^\n]+\\Google\\Drive File Stream\\[\d.]+\\GoogleDriveFS\.exe,\d+\n\[ViewState\]\nMode=\nVid=\nFolderType=Generic\nLogo=$/i;
  if (!driveIcon.test(text)) return false;
  await fs.unlink(file);
  return true;
}

async function removeEmptyCompanyFolder(folder: string) {
  try {
    await fs.rmdir(folder);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return;
    if (code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
    try {
      if (await removeDriveFolderMetadata(folder)) await fs.rmdir(folder);
    } catch (retryError) {
      const { code } = retryError as NodeJS.ErrnoException;
      if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw retryError;
    }
  }
}

/** Remove tracked documents and their company folder if it is empty. */
export async function removeGeneratedFiles(folder: string, pdf: string) {
  if (!path.isAbsolute(folder) || !path.isAbsolute(pdf) || path.extname(pdf).toLowerCase() !== ".pdf")
    throw new Error("Invalid generated file path.");
  const relative = path.relative(folder, pdf);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
    throw new Error("Generated file is outside the profile output folder.");
  const root = await fs.realpath(folder);
  const parent = await fs.realpath(path.dirname(pdf)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (!parent) return;
  if (generatedPathKey(parent) !== generatedPathKey(path.dirname(path.join(root, relative))))
    throw new Error("Generated file has a redirected parent folder.");
  const pdfPath = path.join(parent, path.basename(pdf));
  for (const file of [pdfPath, pdfPath.replace(/\.pdf$/i, ".html")]) {
    try {
      if (!(await fs.lstat(file)).isFile())
        throw new Error("Generated path does not point to a regular file.");
      await fs.unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  const parts = relative.split(path.sep);
  if (parts.length === 4 && /^\d{4}_\d{2}_\d{2}$/.test(parts[1]))
    await removeEmptyCompanyFolder(parent);
}
