import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { CareerRepository } from "./repository";
import { importProfileHtml, normalizeLinkedinHtml } from "./linkedinImport";
import type { ProfileDocument } from "../../../shared/career";

export function profileDocumentFilename(doc: ProfileDocument) {
  let name =
    doc.name
      .replace(/\.(html?|pdf)$/i, "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/[. ]+$/g, "")
      .slice(0, 160) || "Document";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))
    name = "_" + name;
  return name + "." + doc.kind;
}

export class ProfileDocuments {
  constructor(private repo: CareerRepository) {}
  private file(profile: string, document: ProfileDocument) {
    z.string().uuid().parse(profile);
    z.string().uuid().parse(document.id);
    return path.join(
      this.repo.db.root,
      "career",
      "profile-documents",
      profile,
      document.id + "." + document.kind,
    );
  }
  async list(id: string) {
    const p = this.repo.profile(id);
    if (!p.linkedinHtml) return p.profileDocuments;
    const legacy: ProfileDocument = {
      id: randomUUID(),
      name: "LinkedIn profile",
      kind: "html",
      importedAt: Date.now(),
      warnings: [],
    };
    const target = this.file(id, legacy);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, normalizeLinkedinHtml(p.linkedinHtml));
    return this.repo.saveProfile({
      ...p,
      linkedinHtml: "",
      profileDocuments: [...p.profileDocuments, legacy],
    }).profileDocuments;
  }
  async add(id: string, source: string) {
    const docs = await this.list(id);
    if (docs.length >= 100)
      throw new Error("Keep at most 100 documents per profile.");
    const extension = path.extname(source).toLowerCase();
    if (![".pdf", ".html", ".htm"].includes(extension))
      throw new Error("Choose an HTML or PDF file.");
    const stat = await fs.stat(source);
    if (!stat.isFile() || stat.size > 100_000_000)
      throw new Error("Choose a document under 100 MB.");
    const doc: ProfileDocument = {
      id: randomUUID(),
      name: path.basename(source, extension),
      kind: extension === ".pdf" ? "pdf" : "html",
      importedAt: Date.now(),
      warnings: [],
      previewVersion: 2,
    };
    let content: Buffer | string;
    if (doc.kind === "pdf") {
      content = await fs.readFile(source);
      if (!content.subarray(0, 1024).includes(Buffer.from("%PDF-")))
        throw new Error("This file is not a PDF document.");
    } else {
      const imported = await importProfileHtml(source);
      content = imported.html;
      doc.warnings = imported.warnings;
    }
    const target = this.file(id, doc);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
    // Preserve the imported HTML verbatim separately from the safe, bundled preview.
    if (doc.kind === "html")
      await fs.copyFile(source, target.replace(/\.html$/, ".original.html"));
    this.repo.saveProfile({
      ...this.repo.profile(id),
      profileDocuments: [...docs, doc],
    });
    return doc;
  }
  async read(id: string, document: string) {
    const doc = (await this.list(id)).find((d) => d.id === document);
    if (!doc) throw new Error("Document not found in this profile.");
    if (doc.kind === "html" && doc.previewVersion !== 2) {
      const original = this.file(id, doc).replace(/\.html$/, ".original.html");
      if (
        await fs.stat(original).then(
          () => true,
          () => false,
        )
      ) {
        const rebuilt = await importProfileHtml(original);
        // Companion assets may exist only at the import location. Do not discard
        // already bundled assets when an old original still needs those files.
        if (!rebuilt.warnings.length) {
          await fs.writeFile(this.file(id, doc), rebuilt.html);
          const profile = this.repo.profile(id);
          this.repo.saveProfile({
            ...profile,
            profileDocuments: profile.profileDocuments.map((d) =>
              d.id === doc.id ? { ...d, previewVersion: 2, warnings: [] } : d,
            ),
          });
          doc.previewVersion = 2;
        }
      }
    }
    return {
      kind: doc.kind,
      ...(doc.kind === "html" && doc.previewVersion !== 2
        ? {
            notice:
              "Re-import the original HTML file to restore its styling. This older preview has already had some markup removed.",
          }
        : {}),
      content:
        doc.kind === "pdf"
          ? `profiledoc://${id}/${doc.id}`
          : await fs.readFile(this.file(id, doc), "utf8"),
    };
  }
  async generatedPdf(id: string, key: string, kind: "resume" | "cover") {
    const field=kind==="resume"?"resumePath":"coverPath";
    const row=this.repo.db.connection.prepare(`
      SELECT json_extract(d.data, '$.${field}') AS file, json_extract(p.data, '$.outputFolder') AS folder
      FROM career_documents d JOIN career_profiles p ON p.id=d.profile_id WHERE d.profile_id=? AND d.id=?
    `).get(id,key);
    if(typeof row?.file!=="string"||typeof row.folder!=="string"||!path.isAbsolute(row.file)||!path.isAbsolute(row.folder)||path.extname(row.file).toLowerCase()!==".pdf")return;
    try {
      const [file,folder]=await Promise.all([fs.realpath(row.file),fs.realpath(row.folder)]);
      const relative=path.relative(folder,file);
      if(!relative||relative===".."||relative.startsWith(".."+path.sep)||path.isAbsolute(relative))return;
      if(!(await fs.stat(file)).isFile())return;
      const handle=await fs.open(file,"r");
      try {
        const header=Buffer.alloc(5);
        await handle.read(header,0,header.length,0);
        if(header.toString()==="%PDF-")return file;
      }finally{await handle.close();}
    }catch{/* Unavailable PDFs fall back to the saved HTML. */}
  }
  async response(request: Request) {
    try {
      if (!["GET", "HEAD"].includes(request.method))
        return new Response(null, { status: 405 });
      const url=new URL(request.url);
      const id=z.string().uuid().parse(url.hostname);
      const [key,kind,...extra]=url.pathname.slice(1).split("/");
      z.string().uuid().parse(key);
      if(extra.length)return new Response(null,{status:404});
      if(kind==="resume"||kind==="cover"){
        const file=await this.generatedPdf(id,key,kind);
        return file?await this.pdfResponse(request,file,kind+".pdf"):new Response(null,{status:404});
      }
      if(kind!==undefined)return new Response(null,{status:404});
      // Protocol reads need only the matching PDF metadata, never legacy HTML migration or a whole profile payload.
      const row = this.repo.db.connection
        .prepare(
          "SELECT entry.value AS data FROM career_profiles p, json_each(p.data,'$.profileDocuments') entry WHERE p.id=? AND json_extract(entry.value,'$.id')=? AND json_extract(entry.value,'$.kind')='pdf'",
        )
        .get(id, key);
      const doc = row
        ? (JSON.parse(String(row.data)) as ProfileDocument)
        : undefined;
      if (!doc) return new Response(null, { status: 404 });
      return await this.pdfResponse(request,this.file(id,doc),"profile.pdf");
    } catch {
      return new Response(null, { status: 404 });
    }
  }
  private async pdfResponse(request:Request,file:string,name:string) {
      const size=(await fs.stat(file)).size;
      let start = 0,
        end = size - 1,
        status = 200;
      const headers: Record<string, string> = {
        "Content-Type": "application/pdf",
        "Content-Disposition": "inline; filename="+name,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      };
      const range = request.headers.get("range");
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!match || (!match[1] && !match[2]))
          return new Response(null, { status: 416 });
        start = match[1]
          ? Number(match[1])
          : Math.max(0, size - Number(match[2]));
        end =
          match[1] && match[2]
            ? Math.min(size - 1, Number(match[2]))
            : size - 1;
        if (
          !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) ||
          start >= size ||
          end < start
        )
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${size}` },
          });
        status = 206;
        headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
      }
      headers["Content-Length"] = String(end - start + 1);
      const body =
        request.method === "HEAD"
          ? null
          : (Readable.toWeb(
              createReadStream(file, { start, end }),
            ) as ReadableStream<Uint8Array>);
      return new Response(body, { status, headers });
  }
  async download(id: string, document: string, destination: string) {
    const doc = (await this.list(id)).find((item) => item.id === document);
    if (!doc) throw new Error("Document not found in this profile.");
    if (!path.isAbsolute(destination))
      throw new Error("Choose an absolute download location.");
    const stored = this.file(id, doc);
    let source = stored;
    if (doc.kind === "html") {
      const original = stored.replace(/\.html$/, ".original.html");
      try {
        await fs.access(original);
        source = original;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    // Do not overwrite the application's stored originals or previews.
    const storage = path.resolve(
      this.repo.db.root,
      "career",
      "profile-documents",
    );
    const relative = path.relative(storage, path.resolve(destination));
    if (
      !relative ||
      (!relative.startsWith(".." + path.sep) &&
        relative !== ".." &&
        !path.isAbsolute(relative))
    )
      throw new Error(
        "Choose a download location outside the app's document storage.",
      );
    await fs.copyFile(source, destination);
    return destination;
  }
  async rename(id: string, document: string, name: string) {
    name = z.string().trim().min(1).max(500).parse(name);
    const docs = await this.list(id);
    if (!docs.some((d) => d.id === document))
      throw new Error("Document not found in this profile.");
    return this.repo.saveProfile({
      ...this.repo.profile(id),
      profileDocuments: docs.map((d) =>
        d.id === document ? { ...d, name } : d,
      ),
    }).profileDocuments;
  }
  async remove(id: string, document: string) {
    const docs = await this.list(id),
      doc = docs.find((d) => d.id === document);
    if (!doc) throw new Error("Document not found in this profile.");
    await fs.unlink(this.file(id, doc)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (doc.kind === "html")
      await fs
        .unlink(this.file(id, doc).replace(/\.html$/, ".original.html"))
        .catch((e: NodeJS.ErrnoException) => {
          if (e.code !== "ENOENT") throw e;
        });
    return this.repo.saveProfile({
      ...this.repo.profile(id),
      profileDocuments: docs.filter((d) => d.id !== document),
    }).profileDocuments;
  }
}
