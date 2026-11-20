import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { ProfileDocuments, profileDocumentFilename } from "../../electron/features/career/profileDocuments";
import { applicationSchema, documentSchema, profileSchema } from "../../shared/career";
import { profilePreviewHtml } from "../../shared/careerProfilePreview";
import {
  importProfileHtml,
  normalizeLinkedinHtml,
} from "../../electron/features/career/linkedinImport";
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});
async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "profile-docs-test-"));
  const db = new WorkspaceDatabase(path.join(root, "workspace"));
  const repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  cleanup.push(async () => {
    db.close();
    if (
      !path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep) ||
      !path.basename(root).startsWith("profile-docs-test-")
    )
      throw new Error("Unsafe cleanup");
    await fs.rm(root, { recursive: true, force: true });
  });
  const profile = repo.saveProfile(
    profileSchema.parse({
      id: randomUUID(),
      name: "Example",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  return { root, repo, profile, service: new ProfileDocuments(repo) };
}
it("bundles companion CSS, fonts and images and keeps styling while stripping scripts", async () => {
  const f = await setup(),
    folder = path.join(f.root, "Saved_files");
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, "font.woff2"), "font");
  await fs.writeFile(path.join(folder, "photo.png"), "image");
  await fs.writeFile(
    path.join(folder, "more.css"),
    ".heading{color:rgb(18,52,86)}",
  );
  await fs.writeFile(
    path.join(folder, "style.css"),
    '@import "more.css"; @font-face{font-family:Saved;src:url(font.woff2)} .photo{background:url(photo.png)}',
  );
  const source = path.join(f.root, "Saved.html");
  await fs.writeFile(
    source,
    '<link rel="stylesheet" href="Saved_files/style.css"><h1 class="heading">Profile</h1><img src="Saved_files/photo.png"><script>alert(1)</script>',
  );
  const result = await importProfileHtml(source);
  expect(result.html).toContain(".heading{color:rgb(18,52,86)}");
  expect(result.html).toContain("data:font/woff2;base64,");
  expect(result.html).toContain("data:image/png;base64,");
  expect(result.html).not.toContain("<script");
  expect(result.warnings).toEqual([]);
});
it("preserves CSS instead of silently removing it to fit a size limit", () => {
  expect(() =>
    normalizeLinkedinHtml(
      "<style>" + "a{}".repeat(100) + "</style><h1>Profile</h1>",
      50,
    ),
  ).toThrow("styles are too large");
});
it("does not bundle remote assets or files outside the saved page folder", async () => {
  const f = await setup(),
    folder = path.join(f.root, "page");
  await fs.mkdir(folder);
  await fs.writeFile(path.join(f.root, "private.css"), "PRIVATE_CSS");
  const source = path.join(folder, "Saved.html");
  await fs.writeFile(
    source,
    '<link rel="stylesheet" href="../private.css"><link rel="stylesheet" href="https://example.com/style.css"><h1>Profile</h1>',
  );
  const result = await importProfileHtml(source);
  expect(result.html).not.toContain("PRIVATE_CSS");
  expect(result.html).not.toContain("https://example.com");
  expect(result.warnings).toHaveLength(1);
});
it("migrates legacy HTML once and persists named documents across service restarts", async () => {
  const f = await setup();
  f.repo.saveProfile({
    ...f.profile,
    linkedinHtml: "<style>h1{color:blue}</style><h1>Legacy</h1>",
    linkedinText: "Legacy facts",
  });
  const docs = await f.service.list(f.profile.id);
  expect(docs).toHaveLength(1);
  expect(f.repo.profile(f.profile.id).linkedinHtml).toBe("");
  expect(f.repo.profile(f.profile.id).linkedinText).toBe("Legacy facts");
  const restarted = new ProfileDocuments(f.repo);
  expect(await restarted.list(f.profile.id)).toEqual(docs);
  expect((await restarted.read(f.profile.id, docs[0].id)).content).toContain(
    "Legacy",
  );
  await restarted.rename(f.profile.id, docs[0].id, "Work profile");
  expect((await restarted.list(f.profile.id))[0].name).toBe("Work profile");
});
it("preserves exact original HTML separately from the cleaned preview", async () => {
  const f = await setup();
  const source = path.join(f.root, "Original.html");
  const original = Buffer.from('<html><body><h1>Profile</h1><script>' + "ignored payload ".repeat(500) + '</script></body></html>');
  await fs.writeFile(source, original);
  const doc = await f.service.add(f.profile.id, source);
  const storedOriginal = path.join(f.repo.db.root, "career", "profile-documents", f.profile.id, doc.id + ".original.html");
  expect(await fs.readFile(storedOriginal)).toEqual(original);
  expect((await f.service.read(f.profile.id, doc.id)).content).not.toContain("ignored payload");
  await fs.unlink(source);
  expect(await fs.readFile(storedOriginal)).toEqual(original);
  await f.service.remove(f.profile.id, doc.id);
  await expect(fs.stat(storedOriginal)).rejects.toMatchObject({ code: "ENOENT" });
});
it("keeps document layout, SVG, control attributes and embedded styles in the isolated preview", async () => {
  const f = await setup(), source = path.join(f.root, "Styled.html");
  const raw = '<!DOCTYPE html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="style-src none"><style>.layout{display:grid;grid-template-columns:120px 1fr}.icon{filter:url(#shadow)}</style></head><body><div class="layout"><svg viewBox="0 0 20 20"><defs><filter id="shadow"></filter></defs><circle cx="10" cy="10" r="8"/></svg><input type="checkbox" checked disabled><span>Profile</span></div></body></html>';
  await fs.writeFile(source, raw);
  const result = await importProfileHtml(source);
  expect(result.html).toContain('<!DOCTYPE html>');
  expect(result.html).toContain('<svg viewBox="0 0 20 20">');
  expect(result.html).toContain('type="checkbox" checked disabled');
  expect(result.html).toContain('filter:url(#shadow)');
  expect(result.html).not.toContain('style-src none');
  const doc = await f.service.add(f.profile.id, source);
  f.repo.saveProfile({...f.repo.profile(f.profile.id), profileDocuments: [{...doc, previewVersion: undefined}]});
  const target = path.join(f.repo.db.root,"career","profile-documents",f.profile.id,doc.id+".html");
  await fs.writeFile(target, '<h1>Old stripped preview</h1>');
  expect((await f.service.read(f.profile.id,doc.id)).content).toContain('<svg viewBox="0 0 20 20">');
  expect(f.repo.profile(f.profile.id).profileDocuments[0].previewVersion).toBe(2);
  expect(profilePreviewHtml(result.html)).toMatch(/^<!DOCTYPE html><html lang="en"><head><meta/);
  expect(profilePreviewHtml(result.html)).toContain("script-src 'none'");
  expect(profilePreviewHtml('<!-- <head> fake -->'+raw)).toContain('<head><meta charset="utf-8">');
});
it("imports multiple documents, serves PDF ranges, and removes only the stored copy", async () => {
  const f = await setup(),
    source = path.join(f.root, "Resume.pdf");
  await fs.writeFile(source, "%PDF-1.7\nSynthetic PDF bytes");
  const doc = await f.service.add(f.profile.id, source);
  const pdf = await f.service.read(f.profile.id, doc.id);
  expect(pdf).toEqual({
    kind: "pdf",
    content: `profiledoc://${f.profile.id}/${doc.id}`,
  });
  const response = await f.service.response(
    new Request(pdf.content, { headers: { Range: "bytes=0-4" } }),
  );
  expect(response.status).toBe(206);
  expect(await response.text()).toBe("%PDF-");
  await expect(f.service.rename(f.profile.id, doc.id, " ")).rejects.toThrow();
  expect((await f.service.list(f.profile.id))[0].name).toBe("Resume");
  const other = f.repo.saveProfile(
    profileSchema.parse({ ...f.profile, id: randomUUID(), name: "Other" }),
  );
  await expect(f.service.read(other.id, doc.id)).rejects.toThrow(
    "Document not found",
  );
  await f.service.remove(f.profile.id, doc.id);
  expect(await fs.readFile(source, "utf8")).toContain("%PDF-");
  expect(await f.service.list(f.profile.id)).toEqual([]);
  expect((await f.service.response(new Request(pdf.content))).status).toBe(404);
});

it("preserves embedded SVG CSS with quotes, parentheses and markup-like content", async () => {
  const f = await setup();
  const source = path.join(f.root, "Embedded.html");
  const svg = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'><text fill='rgba(255,255,255,0.6)'>icon</text><image href='image.png'/></svg>`;
  const css = `.icon{background-image:url("${svg}")} [data-view=profile]{color:rgb(18,52,86)}`;
  await fs.writeFile(
    source,
    `<style>${css}</style><style media="print">h1{display:none}</style><h1 data-view="profile">Profile</h1><div hidden>Hidden menu</div><script>bad()</script>`,
  );
  const result = await importProfileHtml(source);
  expect(result.html).toContain(css);
  expect(result.html).toContain('media="print"');
  expect(result.html).toContain('data-view="profile"');
  expect(result.html).toContain("hidden");
  expect(result.html).not.toContain("<script");
  expect(result.warnings).toEqual([]);
});

it("downloads the byte-identical original HTML and PDF and checks document ownership", async () => {
  const f = await setup();
  const html = Buffer.from('<!DOCTYPE html><style>p{color:red}</style><p>Saved original</p><script>original()</script>');
  const pdf = Buffer.from('%PDF-1.7\nOriginal PDF bytes');
  const htmlSource = path.join(f.root, "original.html"), pdfSource = path.join(f.root, "original.pdf");
  await fs.writeFile(htmlSource, html); await fs.writeFile(pdfSource, pdf);
  for (const [source, bytes, ext] of [[htmlSource, html, "html"], [pdfSource, pdf, "pdf"]] as const) {
    const doc = await f.service.add(f.profile.id, source);
    const destination = path.join(f.root, "downloaded." + ext);
    await f.service.download(f.profile.id, doc.id, destination);
    expect(await fs.readFile(destination)).toEqual(bytes);
    await expect(f.service.download(f.profile.id, randomUUID(), destination)).rejects.toThrow("Document not found");
    const other = f.repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Other", createdAt: 1, updatedAt: 1 }));
    await expect(f.service.download(other.id, doc.id, destination)).rejects.toThrow("Document not found");
    await expect(f.service.download(f.profile.id, doc.id, path.join(f.repo.db.root, "career", "profile-documents", "overwrite." + ext))).rejects.toThrow("outside the app");
    expect(profileDocumentFilename({ ...doc, name: '../Unsafe:name.' })).not.toMatch(/[<>:"/\\|?*]/);
  }
});

it("downloads the stored preview when a legacy document has no preserved original", async () => {
  const f = await setup(), source = path.join(f.root, "legacy.html");
  await fs.writeFile(source, '<p>Legacy document</p>');
  const doc = await f.service.add(f.profile.id, source);
  const stored = path.join(f.repo.db.root, "career", "profile-documents", f.profile.id, doc.id + ".html");
  await fs.unlink(stored.replace(/\.html$/, ".original.html"));
  const target = path.join(f.root, "legacy-download.html");
  await f.service.download(f.profile.id, doc.id, target);
  expect(await fs.readFile(target)).toEqual(await fs.readFile(stored));
});

it("serves saved generated PDFs by range and rejects files outside the profile output folder", async () => {
  const f=await setup();
  const folder=path.join(f.root,"generated");
  await fs.mkdir(folder);
  f.repo.saveProfile({...f.profile,outputFolder:folder});
  const application=f.repo.saveApplication(applicationSchema.parse({
    id:randomUUID(),profileId:f.profile.id,title:"Engineer",company:"Example",date:"2026-11-20",createdAt:1,updatedAt:1,
  }));
  const resume=path.join(folder,"Resume.pdf"),cover=path.join(f.root,"Outside.pdf");
  await fs.writeFile(resume,"%PDF-1.7\nSynthetic resume");
  await fs.writeFile(cover,"%PDF-1.7\nOutside the profile folder");
  const doc=f.repo.saveDocument(documentSchema.parse({
    id:randomUUID(),applicationId:application.id,profileId:f.profile.id,createdAt:1,model:"fixture",
    result:{},resumeHtml:"<p>Resume</p>",coverHtml:"<p>Cover</p>",resumePath:resume,coverPath:cover,
  }));
  const url=`profiledoc://${f.profile.id}/${doc.id}`;
  const response=await f.service.response(new Request(url+"/resume",{headers:{Range:"bytes=0-4"}}));
  expect(response.status).toBe(206);
  expect(response.headers.get("Content-Type")).toBe("application/pdf");
  expect(await response.text()).toBe("%PDF-");
  expect((await f.service.response(new Request(url+"/cover"))).status).toBe(404);
  expect((await f.service.response(new Request(`profiledoc://${randomUUID()}/${doc.id}/resume`))).status).toBe(404);
});
