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
  removeGeneratedFiles,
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

    const companyFolder = path.dirname(resume);
    const proof = path.join(companyFolder, "bid-proof.png");
    await fs.writeFile(proof, "test proof");
    await removeGeneratedFiles(root, resume);
    expect(await fs.readdir(companyFolder)).toEqual(
      expect.arrayContaining([path.basename(cover), path.basename(coverHtml), "bid-proof.png"]),
    );
    await removeGeneratedFiles(root, cover);
    expect(await fs.readdir(companyFolder)).toEqual(["bid-proof.png"]);
    await fs.unlink(proof);
    await removeGeneratedFiles(root, cover);
    await expect(fs.stat(companyFolder)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await fs.readdir(path.dirname(companyFolder))).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it.each([true, false])("removes a metadata-only company folder only for a Google Drive icon (%s)", async (driveIcon) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "career-drive-"));
  try {
    const resume = await saveProfilePdf(
      root, { name: "Example", preferredName: "" }, { date: "2026-10-23", company: "Company" },
      "resume", Buffer.from("%PDF-fixture"),
    );
    const folder = path.dirname(resume);
    const icon = [
      "[.ShellClassInfo]",
      "ConfirmFileOp=0",
      String.raw`IconResource=C:\Program Files\Google\Drive File Stream\134.0.1.0\GoogleDriveFS.exe,27`,
      "[ViewState]",
      "Mode=",
      "Vid=",
      "FolderType=Generic",
      "Logo=",
      "",
    ].join("\r\n");
    await fs.writeFile(path.join(folder, "desktop.ini"),
      driveIcon ? icon : icon.replace("Logo=", "Logo=custom.png"), "utf16le");

    await removeGeneratedFiles(root, resume);
    if (driveIcon) await expect(fs.stat(folder)).rejects.toMatchObject({ code: "ENOENT" });
    else expect(await fs.readdir(folder)).toEqual(["desktop.ini"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
