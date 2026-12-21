import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { applicationSchema, documentSchema } from "../../../shared/career";
import { transcriptSchema } from "../../../shared/schema";
import type { WorkspaceDatabase } from "../../infrastructure/database";

const kinds = ["applications", "documents", "transcripts"] as const;
type RecordKind = typeof kinds[number];
const transcriptRecord = z.object({ key: z.string().regex(/^[a-f0-9]{64}$/), data: transcriptSchema });
const schemas = { applications: applicationSchema, documents: documentSchema, transcripts: transcriptRecord };
const tables = { applications: "career_applications", documents: "career_documents", transcripts: "transcripts" } as const;
const maxRecordBytes = 64 * 1024 * 1024;
export const backupRecordsSchema = z.array(z.object({
  kind: z.enum(kinds), count: z.number().int().min(0).max(1_000_000),
  size: z.number().int().min(0).max(1024 ** 4),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})).max(kinds.length);
export type BackupRecords = z.infer<typeof backupRecordsSchema>[number];
export const backupRecordPath = (directory: string, kind: RecordKind) => path.join(directory, "records-" + kind);

export function backupRecordKinds(scope: "all" | "career" | "calendar", version: 3 | 4): RecordKind[] {
  return kinds.filter(kind => scope !== "calendar" &&
    (kind !== "transcripts" || scope === "all") && (kind !== "documents" || version === 3));
}

export function prepareBackupRecords(db: WorkspaceDatabase, directory: string, scope: "all" | "career" | "calendar", progress: (done: number, total: number) => void) {
  const selected = backupRecordKinds(scope, 4);
  const total = selected.reduce((sum, kind) => sum + Number(db.connection.prepare("SELECT count(*) AS count FROM " + tables[kind]).get()?.count), 0);
  let done = 0;
  progress(done, total);
  return selected.map(kind => {
    const fd = fs.openSync(backupRecordPath(directory, kind), "wx");
    const hash = createHash("sha256");
    let size = 0, count = 0;
    let chunks: Buffer[] = [], pendingBytes = 0;
    const flush = () => {
      if (!pendingBytes) return;
      const buffer = Buffer.concat(chunks, pendingBytes);
      let offset = 0;
      while (offset < buffer.length) offset += fs.writeSync(fd, buffer, offset, buffer.length - offset);
      hash.update(buffer);
      chunks = [];
      pendingBytes = 0;
    };
    try {
      const fields = kind === "transcripts" ? "cache_key, data" : "data";
      for (const row of db.connection.prepare("SELECT " + fields + " FROM " + tables[kind]).iterate()) {
        const data = JSON.parse(String(row.data));
        const record = schemas[kind].parse(kind === "transcripts" ? { key: row.cache_key, data } : data);
        const encoded = Buffer.from(JSON.stringify(record) + "\n");
        if (encoded.length > maxRecordBytes) throw new Error("A saved " + kind + " record exceeds the 64 MB backup record limit.");
        chunks.push(encoded);
        pendingBytes += encoded.length;
        size += encoded.length;
        count++;
        if (pendingBytes >= 1024 * 1024) flush();
        progress(++done, total);
      }
      flush();
      return { kind, count, size, sha256: hash.digest("hex") };
    } finally { fs.closeSync(fd); }
  });
}

export function* readBackupRecords<K extends RecordKind>(directory: string, kind: K, records: BackupRecords[]): Generator<z.infer<(typeof schemas)[K]>> {
  const entry = records.find(item => item.kind === kind);
  if (!entry) return;
  const fd = fs.openSync(backupRecordPath(directory, kind), "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let tail: Buffer = Buffer.alloc(0), count = 0;
  try {
    for (let size = fs.readSync(fd, buffer); size; size = fs.readSync(fd, buffer)) {
      const input = tail.length ? Buffer.concat([tail, buffer.subarray(0, size)]) : buffer.subarray(0, size);
      let start = 0;
      for (let end = input.indexOf(10); end !== -1; end = input.indexOf(10, start)) {
        if (end - start >= maxRecordBytes || ++count > entry.count) throw new Error("Invalid " + kind + " records in backup.");
        const value = JSON.parse(input.toString("utf8", start, end));
        yield schemas[kind].parse(value) as z.infer<(typeof schemas)[K]>;
        start = end + 1;
      }
      tail = Buffer.from(input.subarray(start));
      if (tail.length >= maxRecordBytes) throw new Error("Invalid " + kind + " record size in backup.");
    }
    if (tail.length || count !== entry.count) throw new Error("Incomplete " + kind + " records in backup.");
  } finally { fs.closeSync(fd); }
}
