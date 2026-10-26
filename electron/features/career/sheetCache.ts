import type { CareerRepository } from "./repository";
/** Revisioned sync chunks and complete local editor views survive restarts. */
export class CareerSheetCache {
  constructor(private repo: CareerRepository) {
    repo.db.connection.exec(`CREATE TABLE IF NOT EXISTS career_sheet_cache (
 profile_id TEXT NOT NULL REFERENCES career_profiles(id) ON DELETE CASCADE,
 spreadsheet_id TEXT NOT NULL,tab TEXT NOT NULL,kind TEXT NOT NULL,start_row INTEGER NOT NULL,end_row INTEGER NOT NULL,
 revision TEXT NOT NULL,data TEXT NOT NULL,
 PRIMARY KEY(profile_id,spreadsheet_id,tab,kind,start_row,end_row));`);
    const legacy = repo.db.connection
      .prepare(
        "SELECT profile_id,spreadsheet_id,tab,start_row,end_row,data FROM career_sheet_cache WHERE kind='values:A:B' AND substr(data,1,10)<>'encrypted:'",
      )
      .all();
    const encrypted = legacy.map((block) => ({
      block,
      sealed: "encrypted:" + repo.cipher.seal(String(block.data)),
    }));
    repo.db.transaction(() => {
      for (const block of encrypted)
        repo.db.connection
          .prepare(
            "UPDATE career_sheet_cache SET data=? WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind='values:A:B' AND start_row=? AND end_row=?",
          )
          .run(
            block.sealed,
            block.block.profile_id,
            block.block.spreadsheet_id,
            block.block.tab,
            block.block.start_row,
            block.block.end_row,
          );
    });
  }
  private encode(kind: string, data: unknown) {
    const raw = JSON.stringify(data);
    return kind === "values:A:B" || kind === "editor:Info"
      ? "encrypted:" + this.repo.cipher.seal(raw)
      : raw;
  }
  private decode(raw: string) {
    return JSON.parse(
      raw.startsWith("encrypted:") ? this.repo.cipher.open(raw.slice(10)) : raw,
    );
  }

  get(
    profile: string,
    sheet: string,
    tab: string,
    kind: string,
    start: number,
    end: number,
    revision: string,
  ): unknown | undefined {
    if (!revision) return undefined;
    const row = this.repo.db.connection
      .prepare(
        "SELECT data FROM career_sheet_cache WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind=? AND start_row=? AND end_row=? AND revision=?",
      )
      .get(profile, sheet, tab, kind, start, end, revision);
    return row ? this.decode(String(row.data)) : undefined;
  }
  put(
    profile: string,
    sheet: string,
    tab: string,
    kind: string,
    start: number,
    end: number,
    revision: string,
    data: unknown,
  ) {
    this.repo.db.connection
      .prepare(
        "INSERT INTO career_sheet_cache VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(profile_id,spreadsheet_id,tab,kind,start_row,end_row) DO UPDATE SET revision=excluded.revision,data=excluded.data",
      )
      .run(
        profile,
        sheet,
        tab,
        kind,
        start,
        end,
        revision,
        this.encode(kind, data),
      );
  }
  /** Complete editor snapshots are local views, independent of cloud revision availability. */
  editor(
    profile: string,
    sheet: string,
    tab: "Info" | "Blacklist",
  ): string[][] | undefined {
    const row = this.repo.db.connection
      .prepare(
        "SELECT data FROM career_sheet_cache WHERE profile_id=? AND spreadsheet_id=? AND tab='@editor' AND kind=? AND start_row=0 AND end_row=0",
      )
      .get(profile, sheet, "editor:" + tab);
    return row ? this.decode(String(row.data)) : undefined;
  }
  saveEditor(
    profile: string,
    sheet: string,
    tab: "Info" | "Blacklist",
    rows: string[][],
  ) {
    this.put(profile, sheet, "@editor", "editor:" + tab, 0, 0, "", rows);
  }
  patch(
    profile: string,
    sheet: string,
    tab: string,
    row: number,
    column: number,
    values: string[][],
  ) {
    const blocks = this.repo.db.connection
      .prepare(
        "SELECT kind,start_row,end_row,data FROM career_sheet_cache WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind LIKE 'values:%' AND start_row<=? AND end_row>=?",
      )
      .all(profile, sheet, tab, row + values.length - 1, row);
    for (const block of blocks) {
      const [first, last] = String(block.kind)
        .slice(7)
        .split(":")
        .map((c) => c.charCodeAt(0) - 65);
      // A status/result edit must not parse and rewrite a large date-only index.
      const width = Math.max(0, ...values.map((row) => row.length));
      if (!width || column > last || column + width - 1 < first) continue;
      const data = this.decode(String(block.data)) as string[][];
      for (let i = 0; i < values.length; i++) {
        const at = row + i;
        if (at < Number(block.start_row) || at > Number(block.end_row))
          continue;
        const index = at - Number(block.start_row);
        while (data.length <= index) data.push([]);
        for (let j = 0; j < values[i].length; j++)
          if (column + j >= first && column + j <= last) {
            while (data[index].length <= column + j - first)
              data[index].push("");
            data[index][column + j - first] = values[i][j];
          }
      }
      this.repo.db.connection
        .prepare(
          "UPDATE career_sheet_cache SET data=? WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind=? AND start_row=? AND end_row=?",
        )
        .run(
          this.encode(String(block.kind), data),
          profile,
          sheet,
          tab,
          block.kind,
          block.start_row,
          block.end_row,
        );
    }
  }
  /** Resolve grid hyperlink labels with one decode/write per cached chunk. */
  patchLinks(
    profile: string,
    sheet: string,
    tab: string,
    links: Map<number, Map<number, string>>,
  ) {
    if (!links.size) return;
    const numbers = [...links.keys()];
    const blocks = this.repo.db.connection
      .prepare(
        "SELECT start_row,end_row,data FROM career_sheet_cache WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind='values:A:O' AND start_row<=? AND end_row>=?",
      )
      .all(profile, sheet, tab, Math.max(...numbers), Math.min(...numbers));
    for (const block of blocks) {
      const data = this.decode(String(block.data)) as string[][];
      let changed = false;
      for (const [row, cells] of links) {
        if (row < Number(block.start_row) || row > Number(block.end_row))
          continue;
        const index = row - Number(block.start_row);
        while (data.length <= index) data.push([]);
        for (const [column, value] of cells) {
          if (data[index][column] === value) continue;
          while (data[index].length <= column) data[index].push("");
          data[index][column] = value;
          changed = true;
        }
      }
      if (changed)
        this.repo.db.connection
          .prepare(
            "UPDATE career_sheet_cache SET data=? WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind='values:A:O' AND start_row=? AND end_row=?",
          )
          .run(
            JSON.stringify(data),
            profile,
            sheet,
            tab,
            block.start_row,
            block.end_row,
          );
    }
  }
  row(
    profile: string,
    sheet: string,
    tab: string,
    row: number,
    revision?: string,
  ): string[] | undefined {
    const block = this.repo.db.connection
      .prepare(
        "SELECT start_row,data FROM career_sheet_cache WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind='values:A:O' AND start_row<=? AND end_row>=? AND (?='' OR revision=?) LIMIT 1",
      )
      .get(profile, sheet, tab, row, row, revision || "", revision || "");
    return block
      ? JSON.parse(String(block.data))[row - Number(block.start_row)] || []
      : undefined;
  }
  values(
    profile: string,
    sheet: string,
    tab: string,
    kind: string,
    revision: string,
  ): string[][] | undefined {
    const blocks = this.repo.db.connection
      .prepare(
        "SELECT start_row,end_row,data FROM career_sheet_cache WHERE profile_id=? AND spreadsheet_id=? AND tab=? AND kind=? AND revision=? ORDER BY start_row",
      )
      .all(profile, sheet, tab, kind, revision);
    if (!blocks.length || Number(blocks[0].start_row) !== 1) return undefined;
    let next = 1;
    const result: string[][] = [];
    for (const block of blocks) {
      if (Number(block.start_row) !== next) return undefined;
      const rows = this.decode(String(block.data)) as string[][];
      for (let at = Number(block.start_row); at <= Number(block.end_row); at++)
        result.push(rows[at - Number(block.start_row)] || []);
      next = Number(block.end_row) + 1;
    }
    while (result.length && !result.at(-1)?.some(Boolean)) result.pop();
    return result;
  }
  invalidate(profile: string, sheet: string, tabs: string[]) {
    for (const tab of tabs)
      this.repo.db.connection
        .prepare(
          "DELETE FROM career_sheet_cache WHERE profile_id=? AND spreadsheet_id=? AND tab=?",
        )
        .run(profile, sheet, tab);
  }
  retag(
    profile: string,
    sheet: string,
    oldRevision: string,
    newRevision: string,
  ) {
    if (!oldRevision || !newRevision) return;
    this.repo.db.connection
      .prepare(
        "UPDATE career_sheet_cache SET revision=? WHERE profile_id=? AND spreadsheet_id=? AND revision=?",
      )
      .run(newRevision, profile, sheet, oldRevision);
  }
}
