import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { NativeCareerSheets } from "../../electron/features/career/nativeSheets";
import { profileSchema, applicationSchema } from "../../shared/career";
import { visibleLogHeaders } from "../../shared/careerWorkbook";
const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-gsheet-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, {
      seal: (s) => "sealed:" + s,
      open: (s) => s.slice(7),
    });
  disposers.push(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const p = repo.saveProfile(
    profileSchema.parse({
      id: randomUUID(),
      name: "Example",
      sheetId: "native-sheet",
      driveFolderId: "drive-folder",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const names = [
    "Overview",
    "O'Neil - Blacklist",
    "O'Neil - Logs",
    "O'Neil - Info",
  ];
  const tables: Record<string, any[][]> = {
    Overview: [
      ["Date", "Applied"],
      ["10/24/2026", 2],
      ["Total", 2],
      ["Fee", "$0.10"],
    ],
    [names[1]]: [
      ["Company", "", "", "", ""],
      ["Common", "Profile", "Temporary", "", "Allowed Tech Stacks"],
      ["Shared Co", "Profile Co", "Temp Co", "", "Python"],
    ],
    [names[2]]: [
      [...visibleLogHeaders],
      [null, "10/24/2026"],
      [
        1,
        "10/24/2026",
        "Engineer",
        "One",
        "https://example.com/one",
        "Job text",
        "Python",
        "JD: $140000 - $180000",
        "Applied",
        "",
        "",
        "",
        "",
        "",
        "Pending",
      ],
      [
        2,
        "10/24/2026",
        "Developer",
        "Two",
        "https://example.com/two",
        "Description",
        "React",
        "",
        "Not Applied",
      ],
      [
        3,
        "10/23/2026",
        "Engineer",
        "Three",
        "https://example.com/three",
        "Description",
        "Python",
        "",
        "Not Applied",
      ],
    ],
    [names[3]]: [
      ["", ""],
      ["Name:", "Example Person"],
      ["Preferred Name:", "Example"],
      ["Email:", "example@example.com"],
      ["City, state:", "Portland, OR"],
      ["DOB:", "01/02"],
      ["SSN:", "0059"],
      ["Password:", "test-only-password"],
      ["Bid Prompt:", "Use verified facts."],
      ["Custom answer:", "Keep me"],
    ],
  };
  let red = new Set([3, 5]);
  const request = vi.fn(
    async (
      _id: string,
      url: string,
      method = "GET",
      body?: any,
      _retry = true,
    ): Promise<any> => {
      const parsed = new URL(url),
        pathname = decodeURIComponent(parsed.pathname);
      if (parsed.searchParams.has("includeGridData"))
        return {
          sheets: [
            {
              data: [
                {
                  startRow: 0,
                  rowData: tables[names[2]].map((_, i) => ({
                    values: [
                      {
                        effectiveFormat: red.has(i + 1)
                          ? { backgroundColorStyle: { rgbColor: { red: 1 } } }
                          : {},
                      },
                    ],
                  })),
                },
              ],
            },
          ],
        };
      if (pathname.endsWith("/values:batchUpdate")) {
        for (const change of body.data) {
          const [title, a1] = change.range.split("!"),
            tab = title.slice(1, -1).replace(/''/g, "'"),
            match = /^([A-Z]+)(\d+)/.exec(a1)!;
          const column = match[1].charCodeAt(0) - 65,
            row = Number(match[2]) - 1;
          for (const [i, values] of change.values.entries()) {
            tables[tab][row + i] ??= [];
            for (const [j, value] of values.entries())
              tables[tab][row + i][column + j] = value;
          }
        }
        return {};
      }
      if (pathname.endsWith(":batchUpdate")) {
        for (const change of body.requests || []) {
          if (change.deleteDimension) {
            const { startIndex, endIndex } = change.deleteDimension.range;
            tables[names[2]].splice(startIndex, endIndex - startIndex);
            red = new Set(
              [...red]
                .filter((r) => r - 1 < startIndex || r - 1 >= endIndex)
                .map((r) =>
                  r - 1 >= endIndex ? r - (endIndex - startIndex) : r,
                ),
            );
          } else throw new Error("Unexpected layout mutation");
        }
        return {};
      }
      const at = pathname.indexOf("/values/");
      if (at >= 0) {
        const range = pathname.slice(at + 8),
          [quoted] = range.split("!"),
          title = quoted.slice(1, -1).replace(/''/g, "'");
        if (range.endsWith(":append")) {
          tables[title].push(...body.values);
          return { updates: { updatedRange: quoted + "!A6:O6" } };
        }
        return { values: tables[title].map((row) => [...row]) };
      }
      return {
        sheets: names.map((title, sheetId) => ({
          properties: {
            title,
            sheetId,
            gridProperties: { rowCount: 1000, columnCount: 26 },
          },
        })),
      };
    },
  );
  return {
    db,
    repo,
    p,
    names,
    tables,
    request,
    service: new NativeCareerSheets(repo, { request } as any),
  };
}
it("reads the actual four tabs, maps private Info fields and keeps red rows available for explicit cleanup", async () => {
  const f = fixture(),
    summary = await f.service.pull(f.p.id);
  expect(summary.titles.Logs).toBe("O'Neil - Logs");
  expect(summary.overview[3]).toEqual(["Fee", "$0.10"]);
  expect(summary.redCount).toBe(2);
  expect(f.service.applications(f.p.id)).toHaveLength(3);
  expect(f.service.applications(f.p.id).filter((a) => a.excluded)).toHaveLength(
    2,
  );
  expect(f.repo.privateProfile(f.p.id)).toMatchObject({
    ssn: "0059",
    dob: "01/02",
    applicationPassword: "test-only-password",
  });
  expect(JSON.stringify(f.service.summary(f.p.id))).not.toContain(
    "test-only-password",
  );
  expect(
    f.request.mock.calls.every(
      (call) => call[2] === undefined || call[2] === "GET",
    ),
  ).toBe(true);
});
it("updates only changed cells and leaves Overview, unknown fields and formatting alone", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const old = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.request.mockClear();
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, comment: "=literal text" }],
    undefined,
    [old],
  );
  const writes = f.request.mock.calls.filter((call) =>
    call[1].includes("/values:batchUpdate"),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0][3]).toEqual({
    valueInputOption: "RAW",
    data: [{ range: "'O''Neil - Logs'!J4", values: [["=literal text"]] }],
  });
  expect(f.tables.Overview[3][1]).toBe("$0.10");
  expect(
    f.request.mock.calls.some(
      (call) =>
        call[1].includes(":batchUpdate") &&
        !call[1].includes("/values:batchUpdate"),
    ),
  ).toBe(false);
});
it("rejects conflicting external edits before writing the selected cells", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const old = f.service.applications(f.p.id).find((a) => a.company === "Two")!;
  f.tables[f.names[2]][3][9] = "Changed in browser";
  f.request.mockClear();
  await expect(
    f.service.updateApplications(
      f.p.id,
      [{ ...old, comment: "Changed in app" }],
      undefined,
      [old],
    ),
  ).rejects.toThrow("changed in Google Sheets");
  expect(f.request.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});
it("deletes only selected red application-link rows in descending order, preserving nonselected rows", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const selected = f.service.applications(f.p.id).map((a) => a.id);
  f.request.mockClear();
  expect(await f.service.remove(f.p.id, selected, true)).toBe(2);
  const writes = f.request.mock.calls.filter((call) =>
    call[1].endsWith(":batchUpdate"),
  );
  expect(
    writes[0][3].requests.map((request: any) => request.deleteDimension.range),
  ).toEqual([
    { sheetId: 2, dimension: "ROWS", startIndex: 4, endIndex: 5 },
    { sheetId: 2, dimension: "ROWS", startIndex: 2, endIndex: 3 },
  ]);
  expect(f.service.applications(f.p.id).map((a) => a.company)).toEqual(["Two"]);
  expect(f.tables[f.names[2]][1][1]).toBe("10/24/2026");
});
it("writes the common blacklist only in A and leaves profile-specific columns intact", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  f.request.mockClear();
  await f.service.writeCommon(f.p.id, ["New common", "Another common"]);
  const write = f.request.mock.calls.find((call) =>
    call[1].includes("/values:batchUpdate"),
  )!;
  expect(write[3].data[0].range).toBe("'O''Neil - Blacklist'!A3:A4");
  expect(f.tables[f.names[1]][2].slice(1)).toEqual([
    "Profile Co",
    "Temp Co",
    "",
    "Python",
  ]);
});
it("saves Info values in B without renaming labels or removing custom rows", async () => {
  const f = fixture(),
    expected = await f.service.readInfo(f.p.id),
    rows = expected.map((row) => [...row]);
  rows[3][1] = "updated@example.com";
  await f.service.writeInfo(f.p.id, rows, expected);
  const write = f.request.mock.calls.find((call) =>
    call[1].includes("/values:batchUpdate"),
  )!;
  expect(write[3].data).toEqual([
    { range: "'O''Neil - Info'!B4", values: [["updated@example.com"]] },
  ]);
  expect(f.tables[f.names[3]][9]).toEqual(["Custom answer:", "Keep me"]);
});
it("appends links through the native Sheets API, deduplicates existing links, and disables ambiguous create retries", async () => {
  const f = fixture();
  await f.service.pull(f.p.id);
  const apps = ["one", "new"].map((value) =>
    applicationSchema.parse({
      id: randomUUID(),
      profileId: f.p.id,
      date: "2026-10-24",
      title: "New engineer",
      company: "New company",
      url: "https://example.com/" + value,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  expect(await f.service.append(f.p.id, apps)).toBe(1);
  const append = f.request.mock.calls.find((call) =>
    call[1].includes(":append"),
  )!;
  expect(append[4]).toBe(false);
  expect(append[3].values).toHaveLength(1);
  expect(append[3].values[0][4]).toBe("https://example.com/new");
});
it("rejects missing tabs instead of creating or replacing sheets", async () => {
  const f = fixture();
  f.request.mockResolvedValue({
    sheets: [{ properties: { title: "Logs", sheetId: 0 } }],
  });
  await expect(f.service.pull(f.p.id)).rejects.toThrow(
    "missing Overview, Blacklist, Info",
  );
  expect(f.request.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});

it("edits a URL using the original row identity and distinguishes repeated links on different dates", async () => {
  const f = fixture();
  const row = [...f.tables[f.names[2]][3]];
  row[1] = "10/22/2026";
  f.tables[f.names[2]].push(row);
  await f.service.pull(f.p.id);
  const old = f.service
    .applications(f.p.id)
    .find((a) => a.company === "Two" && a.date === "2026-10-22")!;
  await f.service.updateApplications(
    f.p.id,
    [{ ...old, url: "https://example.com/updated", comment: "Only older row" }],
    undefined,
    [old],
  );
  expect(f.tables[f.names[2]][3][4]).toBe("https://example.com/two");
  expect(f.tables[f.names[2]][5][4]).toBe("https://example.com/updated");
  expect(f.tables[f.names[2]][5][9]).toBe("Only older row");
});
it("checks only edited blacklist cells while preserving common updates made during editing", async () => {
  const f = fixture(),
    expected = await f.service.readBlacklist(f.p.id),
    rows = expected.map((row) => [...row]);
  rows[2][1] = "Updated profile company";
  rows.push(["", "", "", "", "React"]);
  await f.service.writeCommon(f.p.id, ["Changed common"]);
  await f.service.writeBlacklist(f.p.id, rows, expected);
  expect(f.tables[f.names[1]][2][0]).toBe("Changed common");
  expect(f.tables[f.names[1]][2][1]).toBe("Updated profile company");
  expect(f.tables[f.names[1]][3][4]).toBe("React");
});
