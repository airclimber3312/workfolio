const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs"),
  path = require("node:path");
const { defaults } = require("../dist-electron/shared/schema.js");
(async () => {
  const root = path.resolve("test-results", "native-sheets-" + Date.now());
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, "settings.json"),
    JSON.stringify({ ...defaults, autoNotes: false }),
  );
  const env = { ...process.env, TRANSCRIBER_PROFILE: root };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ["."], env, timeout: 60000 });
  try {
    const page = await app.firstWindow(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept());
    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule);
      const path = require("node:path"),
        { CareerGoogle } = require(
          path.join(
            app.getAppPath(),
            "dist-electron/electron/features/career/google.js",
          ),
        ),
        { visibleLogHeaders } = require(
          path.join(app.getAppPath(), "dist-electron/shared/careerWorkbook.js"),
        );
      globalThis.sheetFixture = { tables: {}, calls: [] };
      for (const name of ["Alpha", "Beta"])
        globalThis.sheetFixture.tables[name] = {
          Overview: [
            ["Date", "Applied"],
            ["10/24/2026", "2"],
            ["Total", "2"],
            ["Fee", "$0.10"],
          ],
          [name + " - Blacklist"]: [
            ["Company"],
            ["Common", "Profile", "Temporary", "", "Allowed Tech Stacks"],
            ["Shared Co", name + " Blocked", "Temp Co", "", "Python"],
          ],
          [name + " - Logs"]: [
            [...visibleLogHeaders],
            ["", "10/24/2026"],
            [
              1,
              "10/24/2026",
              "Engineer",
              name + " Co",
              "https://example.com/" + name,
              "Description",
              "Python",
              "",
              "Not Applied",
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
              "Red Engineer",
              "Red " + name,
              "https://example.com/red-" + name,
              "Description",
              "Python",
              "",
              "Not Applied",
            ],
          ],
          [name + " - Info"]: [
            [""],
            ["Name:", name + " Person"],
            ["Preferred Name:", name],
            ["Email:", name.toLowerCase() + "@example.com"],
            ["Experience:", "Built verified Python APIs."],
            ["Bid Prompt:", "Use verified facts only."],
            ["Custom field:", "Keep this value"],
          ],
        };
      CareerGoogle.prototype.connected = () => true;
      CareerGoogle.prototype.request = async function (
        id,
        url,
        method = "GET",
        body,
      ) {
        const parsed = new URL(url),
          pathname = decodeURIComponent(parsed.pathname),
          name = pathname.includes("/Alpha") ? "Alpha" : "Beta",
          tables = globalThis.sheetFixture.tables[name],
          names = Object.keys(tables);
        globalThis.sheetFixture.calls.push({ url, method, body });
        if (parsed.searchParams.has("includeGridData"))
          return {
            sheets: [
              {
                data: [
                  {
                    startRow: 0,
                    rowData: tables[name + " - Logs"].map((row) => ({
                      values: [
                        {
                          effectiveFormat: row[4]?.includes("/red-")
                            ? { backgroundColor: { red: 1 } }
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
              match = /^([A-Z]+)(\d+)/.exec(a1),
              column = match[1].charCodeAt(0) - 65,
              row = +match[2] - 1;
            for (const [i, values] of change.values.entries()) {
              tables[tab][row + i] ??= [];
              for (const [j, value] of values.entries())
                tables[tab][row + i][column + j] = value;
            }
          }
          return {};
        }
        if (pathname.endsWith(":batchUpdate")) {
          for (const change of body.requests) {
            if (!change.deleteDimension)
              throw Error("Unexpected layout change");
            const { startIndex, endIndex } = change.deleteDimension.range;
            tables[name + " - Logs"].splice(startIndex, endIndex - startIndex);
          }
          return {};
        }
        const at = pathname.indexOf("/values/");
        if (at >= 0) {
          const range = pathname.slice(at + 8),
            title = range.split("!")[0].slice(1, -1).replace(/''/g, "'");
          if (range.endsWith(":append")) {
            tables[title].push(...body.values);
            return { updates: {} };
          }
          return { values: tables[title].map((r) => [...r]) };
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
      };
    });
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Import service-account JSON",
        exact: true,
      }),
    ).toBeVisible();
    for (const name of ["Alpha", "Beta"]) {
      await page
        .getByRole("button", { name: "Link profile", exact: true })
        .click();
      await page.getByLabel("Profile label", { exact: true }).fill(name);
      await page
        .getByLabel("Google Sheet URL or ID", { exact: true })
        .fill("https://docs.google.com/spreadsheets/d/" + name + "/edit");
      await page
        .getByLabel("Google Drive output folder URL or ID", { exact: true })
        .fill("https://drive.google.com/drive/folders/" + name + "-folder");
      await page
        .getByRole("button", { name: "Link & read Google Sheet", exact: true })
        .click();
      await expect(page.locator(".native-profile-dialog")).toHaveCount(0);
    }
    await expect(page.locator(".native-profile-row")).toHaveCount(2);
    await expect(page.getByLabel("Select profile Alpha")).toBeChecked();
    await expect(page.getByLabel("Select profile Beta")).toBeChecked();
    await page
      .getByRole("button", {
        name: "Paste links to selected profiles",
        exact: true,
      })
      .click();
    await page
      .getByLabel("Job links to Google Sheets", { exact: true })
      .fill("https://example.com/new");
    await page
      .getByRole("button", {
        name: "Add to selected Google Sheets",
        exact: true,
      })
      .click();
    await expect(page.locator(".native-profile-dialog")).toHaveCount(0);
    let remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"])
      expect(
        remote[name][name + " - Logs"].some(
          (r) => r[4] === "https://example.com/new",
        ),
      ).toBe(true);
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Overview", exact: true })
      .click();
    await expect(page.locator(".native-overview")).toContainText("$0.10");
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Blacklists", exact: true })
      .click();
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .fill("Common One\nCommon Two");
    await page
      .getByRole("button", {
        name: "Write common blacklist to 2 Sheets",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Write common blacklist to 2 Sheets",
        exact: true,
      }),
    ).toBeEnabled();
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"]) {
      expect(remote[name][name + " - Blacklist"][2]).toEqual([
        "Common One",
        name + " Blocked",
        "Temp Co",
        "",
        "Python",
      ]);
      expect(remote[name][name + " - Blacklist"][3][0]).toBe("Common Two");
    }
    await page
      .getByLabel("Profile blacklist companies", { exact: true })
      .fill("Beta Blocked\nNew profile company");
    await page.getByLabel("React", { exact: true }).check();
    await page
      .getByRole("button", {
        name: "Save blacklist to Google Sheets",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Save blacklist to Google Sheets",
        exact: true,
      }),
    ).toBeDisabled();
    await expect
      .poll(() =>
        app.evaluate(
          () => globalThis.sheetFixture.tables.Beta["Beta - Blacklist"][3]?.[1],
        ),
      )
      .toBe("New profile company");
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(remote.Beta["Beta - Blacklist"][3][1]).toBe("New profile company");
    expect(remote.Beta["Beta - Blacklist"].slice(2).map((r) => r[4])).toContain(
      "React",
    );
    expect(remote.Alpha["Alpha - Blacklist"][2][4]).toBe("Python");
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Profile info", exact: true })
      .click();
    await page
      .getByLabel("Info Email:", { exact: true })
      .fill("changed@example.com");
    await page
      .getByRole("button", { name: "Save Info to Google Sheets", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Save Info to Google Sheets",
        exact: true,
      }),
    ).toBeDisabled();
    await expect
      .poll(() =>
        app.evaluate(
          () => globalThis.sheetFixture.tables.Beta["Beta - Info"][3][1],
        ),
      )
      .toBe("changed@example.com");
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(remote.Beta["Beta - Info"][3][1]).toBe("changed@example.com");
    expect(remote.Beta["Beta - Info"][6][1]).toBe("Keep this value");
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Jobs & generation", exact: true })
      .click();
    await page
      .getByLabel("Job date", { exact: true })
      .selectOption("2026-10-24");
    await page
      .getByRole("button", { name: "Remove red rows from Sheets", exact: true })
      .click();
    await expect(page.locator(".native-red-row")).toHaveCount(0);
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"]) {
      expect(
        remote[name][name + " - Logs"].some((r) => r[4]?.includes("/red-")),
      ).toBe(false);
      expect(remote[name][name + " - Logs"][1][1]).toBe("10/24/2026");
    }
    // Exercise actual generation orchestration, PDF printing and partial-upload retry.
    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path"),
        poe = require(
          path.join(
            app.getAppPath(),
            "dist-electron/electron/features/career/poe.js",
          ),
        ),
        { CareerGoogle } = require(
          path.join(
            app.getAppPath(),
            "dist-electron/electron/features/career/google.js",
          ),
        );
      globalThis.generationFixture = { generated: 0, uploads: 0, pdfs: [] };
      poe.generateCareer = async (_key, _model, p) => {
        globalThis.generationFixture.generated++;
        return poe.normalizeCareerResponse(
          {
            summary: "Built verified Python APIs.",
            tech_stack: ["Python"],
            cover_letter: "Dear team, I build Python APIs.",
          },
          p,
        );
      };
      CareerGoogle.prototype.validateFolder = async () => ({
        driveId: "shared-drive",
      });
      CareerGoogle.prototype.uploadPdf = async function (
        _id,
        _name,
        bytes,
        fileId,
      ) {
        const f = globalThis.generationFixture;
        f.uploads++;
        f.pdfs.push(bytes.subarray(0, 4).toString());
        if (f.uploads === 2) throw Error("Fixture cover upload failed");
        const id = fileId || "generated-" + f.uploads;
        return { id, url: "https://drive.google.com/file/d/" + id + "/view" };
      };
    });
    const snapshot = await page.evaluate(() =>
        window.desktop.careerBatchSnapshot(),
      ),
      profile = snapshot.profiles.find((p) => p.preferredName === "Alpha"),
      job = snapshot.applications.find(
        (a) => a.profileId === profile.id && a.company === "Alpha Co",
      );
    await page.evaluate(
      (a) =>
        window.desktop.careerSaveApplication({
          ...a,
          validity: "Valid",
          validityReason: "Manually reviewed",
        }),
      job,
    );
    await page.evaluate(
      ({ pid, jid }) => window.desktop.careerBatchStart("tailor", [pid], [jid]),
      { pid: profile.id, jid: job.id },
    );
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => !(await window.desktop.careerBatchSnapshot()).running,
          ),
        { timeout: 30000 },
      )
      .toBe(true);
    let queue = await page.evaluate(() => window.desktop.careerBatchSnapshot());
    expect(queue.tasks.find((t) => t.applicationId === job.id).state).toBe(
      "Error",
    );
    await page.evaluate(
      (pid) => window.desktop.careerBatchStart("retry", [pid]),
      profile.id,
    );
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => !(await window.desktop.careerBatchSnapshot()).running,
          ),
        { timeout: 30000 },
      )
      .toBe(true);
    queue = await page.evaluate(() => window.desktop.careerBatchSnapshot());
    expect(queue.tasks.find((t) => t.applicationId === job.id).state).toBe(
      "Done",
    );
    const generated = await app.evaluate(() => globalThis.generationFixture);
    expect(generated.generated).toBe(1);
    expect(generated.pdfs.every((value) => value === "%PDF")).toBe(true);
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    const done = remote.Alpha["Alpha - Logs"].find(
      (r) => r[4] === "https://example.com/Alpha",
    );
    expect(done[10]).toMatch(/^https:\/\/drive.google.com/);
    expect(done[11]).toMatch(/^https:\/\/drive.google.com/);
    expect(done[14]).toBe("DONE");
    await page.screenshot({
      path: path.join(root, "native-sheets.png"),
      fullPage: true,
    });
    expect(errors).toEqual([]);
    const calls = await app.evaluate(() => globalThis.sheetFixture.calls);
    expect(calls.filter((c) => c.url.includes(":append"))).toHaveLength(2);
    expect(
      calls
        .filter(
          (c) =>
            c.url.includes(":batchUpdate") &&
            !c.url.includes("/values:batchUpdate"),
        )
        .every((c) => c.body.requests.every((r) => r.deleteDimension)),
    ).toBe(true);
    console.log(
      "PASS: native Sheets IPC/UI with simulated Google transport: two profiles, direct append, common blacklist, stack checkboxes, Info cell edits, date-scoped red deletion, preserved layout. " +
        root,
    );
  } finally {
    await app
      .evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().forEach((w) => w.destroy()),
      )
      .catch(() => {});
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
