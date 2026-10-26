import { it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  saveGeneratedPdf,
  saveProfilePdf,
  saveProfileHtml,
  profilePdfLocation,
  validateOutputFolder,
} from "../../electron/features/career/localOutput";
it("writes PDFs atomically to the selected local folder with safe names", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-pdf-"));
  try {
    const file = await saveGeneratedPdf(
      root,
      "Company/Job:Resume",
      Buffer.from("%PDF-fixture"),
    );
    expect(path.dirname(file)).toBe(root);
    expect(await fs.readFile(file, "utf8")).toBe("%PDF-fixture");
    await saveGeneratedPdf(
      root,
      "Company/Job:Resume",
      Buffer.from("%PDF-replacement"),
    );
    expect(await fs.readFile(file, "utf8")).toBe("%PDF-replacement");
    expect(
      (await fs.readdir(root)).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
    await expect(validateOutputFolder("")).rejects.toThrow(
      "Select a local output folder",
    );
    await expect(validateOutputFolder(file)).rejects.toThrow("local folder");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("uses profile/date/company folders and the requested document names", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-layout-"));
  try {
    const profile = { name: "Aaron Lew", preferredName: "Aaron" };
    const job = { date: "2026-10-23", company: "Acentra Health" };
    const cover = await saveProfilePdf(
      root,
      profile,
      job,
      "cover",
      Buffer.from("%PDF-cover"),
    );
    expect(path.relative(root, cover)).toBe(
      path.join(
        "Aaron Lew",
        "2026_10_23",
        "Acentra Health",
        "AaroncCoverLetter.pdf",
      ),
    );
    const resume = await saveProfilePdf(
      root,
      profile,
      job,
      "resume",
      Buffer.from("%PDF-resume"),
    );
    expect(path.basename(resume)).toBe("AaroncResume.pdf");
    expect(await fs.readFile(cover, "utf8")).toBe("%PDF-cover");
    const html =
      "<!doctype html><html><head><style>body { color: teal; }</style></head><body>Resume &amp; cover ? r?sum?</body></html>";
    const resumeHtml = await saveProfileHtml(
      root,
      profile,
      job,
      "resume",
      html,
    );
    const coverHtml = await saveProfileHtml(root, profile, job, "cover", html);
    expect(resumeHtml).toBe(resume.replace(/\.pdf$/, ".html"));
    expect(coverHtml).toBe(cover.replace(/\.pdf$/, ".html"));
    expect(await fs.readFile(resumeHtml, "utf8")).toBe(html);
    await saveProfileHtml(
      root,
      profile,
      job,
      "resume",
      "<html>Regenerated</html>",
    );
    expect(await fs.readFile(resumeHtml, "utf8")).toBe(
      "<html>Regenerated</html>",
    );
    expect(await fs.readFile(resume, "utf8")).toBe("%PDF-resume");
    expect(
      (await fs.readdir(path.dirname(resume))).filter((name) =>
        name.endsWith(".tmp"),
      ),
    ).toEqual([]);

    const unsafe = profilePdfLocation(
      { name: "../Aaron", preferredName: "Aaron" },
      { ...job, company: "../Company" },
      "resume",
    );
    expect(
      unsafe.folders.every(
        (part) => !part.includes("/") && !part.includes("\\") && part !== "..",
      ),
    ).toBe(true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
