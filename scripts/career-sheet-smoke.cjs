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
  // This UI suite injects simulated Google transport in the main process.
  // The separate career-worker-smoke suite exercises the production worker boundary.
  const bootstrap = path.join(root, "ui-fixture-main.cjs");
  fs.writeFileSync(
    bootstrap,
    `
    const {app}=require('electron');app.setAppPath(${JSON.stringify(process.cwd())});
    const {ipcMain}=require('electron'),handle=ipcMain.handle.bind(ipcMain);
    ipcMain.handle=(channel,fn)=>handle(channel,async(event,...args)=>{
      if(channel==='career:batch:start')globalThis.lastStartedBatch=args;
      if(channel==='career:batch:start'&&globalThis.captureBatchTargets){globalThis.lastBatchTargets=args;return;}
      if(['career:blacklist:write','career:blacklist:common'].includes(channel)&&globalThis.blacklistSaveGate) await globalThis.blacklistSaveGate;
      return fn(event,...args);
    });
    const {registerCareer}=require(${JSON.stringify(path.resolve("dist-electron/electron/features/career/register.js"))});
    require(${JSON.stringify(path.resolve("dist-electron/electron/features/career/workerService.js"))}).registerCareerWorker=async (...args)=>({...registerCareer(...args),close:async()=>{},reload:async()=>{}});
    require(${JSON.stringify(path.resolve("dist-electron/electron/app/main.js"))});
  `,
  );
  const app = await electron.launch({ args: [bootstrap], env, timeout: 60000 });
  try {
    const page = await app.firstWindow(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const dialogs = [];
    page.on("dialog", (d) => { dialogs.push(d.message()); return d.accept(); });
    await app.evaluate(({ app, dialog, clipboard }) => {
      // Keep clipboard fixtures isolated from other applications on this desktop.
      globalThis.fixtureClipboardText = "";
      clipboard.writeText = async (text) => {
        globalThis.fixtureClipboardText = text;
      };
      clipboard.readText = async () => globalThis.fixtureClipboardText;
      clipboard.read = async () => [];
      const require = process.mainModule.require.bind(process.mainModule);
      const fs = require("node:fs"),
        output = require("node:path").join(
          app.getPath("userData"),
          "generated-pdfs",
        );
      fs.mkdirSync(output, { recursive: true });
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [output],
      });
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
      const { NativeSheetsFixture } = require(
        path.join(app.getAppPath(), "scripts/native-sheets-fixture.cjs"),
      );
      const transport = new NativeSheetsFixture();
      globalThis.sheetFixture = {
        tables: {},
        calls: transport.calls,
        transport,
      };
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
          [name + " - Links"]: [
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
            ["SSN:", "0059"],
            ["DOB:", "09/11"],
            ["Ethnicity:", ""],
          ],
        };
      for (const name of ["Alpha", "Beta"]) {
        const tables = globalThis.sheetFixture.tables[name];
        tables[name + " - Links"].push([
          3,
          "6/1/2026",
          "Archived Engineer",
          "Archived " + name,
          "https://example.com/old-" + name,
          "Old job description",
          "Python",
        ]);
        tables[name + " - Links - old"] = [[...visibleLogHeaders]];
        tables[name + " - Links"][2][4] +=
          "?utm_source=test&custom_tracking=demo";
        transport.add(name, tables, { [name + " - Links"]: [4] });
      }
      CareerGoogle.prototype.connected = () => true;
      const { readSheetTab } = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/readSheetTab.js",
        ),
      );
      CareerGoogle.prototype.readTab = async function (id, tab) {
        const profile = this.repo.profile(id);
        return readSheetTab(profile.sheetId, tab, (url) =>
          this.request(id, url),
        );
      };

      CareerGoogle.prototype.request = async function (...args) {
        if (
          globalThis.sheetFixture.delayOverview &&
          decodeURIComponent(args[1]).includes("/values/'Overview'!")
        )
          await (globalThis.sheetFixture.overviewGate ||
            new Promise((resolve) => setTimeout(resolve, 600)));
        return transport.request(...args);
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
    ).toHaveCount(0);
      await app.evaluate(({app}) => {
      const require=process.mainModule.require.bind(process.mainModule), path=require("node:path");
      const {WorkspaceDatabase}=require(path.join(app.getAppPath(),"dist-electron/electron/infrastructure/database"));
      const {CareerRepository}=require(path.join(app.getAppPath(),"dist-electron/electron/features/career/repository"));
      const db=new WorkspaceDatabase(app.getPath("userData")), repo=new CareerRepository(db);
      repo.setGlobalBlacklist(["Saved common"]); repo.setCommonTemporaryBlacklist(["Saved temporary"]);
      repo.setSecret("google-service-account",JSON.stringify({client_email:"fixture@example.iam.gserviceaccount.com"}));
      db.close();
    });
    for (const name of ["Alpha", "Beta"]) {
      await page
        .getByRole("button", { name: "Link profile", exact: true })
        .click();
      const templateLink = page.getByRole("link", {
        name: "Open template sheet",
        exact: true,
      });
      await expect(templateLink).toHaveAttribute(
        "href",
        "https://docs.google.com/spreadsheets/d/1XUcrSv1H889637VFYorTQKKOjtCvUN9d2C8keqttEeg",
      );
      await app.evaluate(({ shell }) => {
        shell.openExternal = async (url) => {
          globalThis.openedSheetTemplate = url;
        };
      });
      await templateLink.click();
      await expect
        .poll(() => app.evaluate(() => globalThis.openedSheetTemplate))
        .toBe(
          "https://docs.google.com/spreadsheets/d/1XUcrSv1H889637VFYorTQKKOjtCvUN9d2C8keqttEeg",
        );
      await page.getByLabel("Profile label", { exact: true }).fill(name);
      await page
        .getByLabel("Google Sheet URL or ID", { exact: true })
        .fill("https://docs.google.com/spreadsheets/d/" + name + "/edit");
      await page
        .getByLabel("Matching Google Drive folder URL or ID", { exact: true })
        .fill("fixture-drive-root");
      await page
        .getByRole("button", { name: "Select local folder", exact: true })
        .click();
      await expect(
        page.getByLabel("Local resume and cover letter folder", {
          exact: true,
        }),
      ).not.toHaveValue("");
      await page
        .getByRole("button", { name: "Link & read Google Sheet", exact: true })
        .click();
      await expect(page.locator(".native-profile-dialog")).toHaveCount(0);
    }
    expect(await app.evaluate(() => ["Alpha","Beta"].map(name => globalThis.sheetFixture.tables[name][name+" - Blacklist"][2].slice(0,5)))).toEqual([
      ["Saved common","Saved temporary","Temp Co","","Python"],
      ["Saved common","Saved temporary","Temp Co","","Python"],
    ]);
    await app.evaluate(() => {globalThis.sheetFixture.transport.mutate("Alpha", tables => {tables["Alpha - Blacklist"][2][0]="Stale sheet company"; tables["Alpha - Blacklist"][2][1]="Stale temporary";});});
    await page.getByRole("button",{name:"Open profile Alpha",exact:true}).click();
    await page.getByRole("button",{name:"Sync shared lists to this profile",exact:true}).click();
    await expect.poll(() => app.evaluate(() => globalThis.sheetFixture.tables.Alpha["Alpha - Blacklist"][2].slice(0,5))).toEqual(["Saved common","Saved temporary","Temp Co","","Python"]);
    await page.evaluate(async () => {
      const p=(await window.desktop.careerSnapshot()).profiles.find(p=>p.sheetId==="Alpha");
      await window.desktop.careerWriteCommonBlacklist([p.id],[],[]);
    });
    const emptyProfiles = await page.evaluate(() =>
      window.desktop.careerSnapshot(),
    );
    expect(
      emptyProfiles.profiles.every(
        (p) => !p.defaultResumeTemplate && !p.defaultCoverTemplate,
      ),
    ).toBe(true);
    await expect(page.locator(".career-readiness-alert")).toContainText("Add a Poe API key");
    await page.locator(".career-readiness-alert").screenshot({path:path.join(root,"workflow-setup-alert.png")});
    await page.getByRole("button",{name:"Batch workspace",exact:true}).click();
    await expect(page.getByRole("checkbox",{name:"Select profile Alpha",exact:true})).toBeDisabled();
    await expect(page.getByRole("checkbox",{name:"Select profile Beta",exact:true})).toBeDisabled();
    await page.evaluate(async()=>{
      await window.desktop.careerConfig({model:"GPT-5",poeKey:"fixture-poe-api-key"});
      for(const p of (await window.desktop.careerSnapshot()).profiles) {
        const active=await window.desktop.careerSaveProfileStatus(p.id,"Active");
        await window.desktop.careerSaveProfile({...active,tailoringPrompt:"Generate using verified facts only."});
      }
    });
    await page
      .getByRole("button", { name: "Open profile Alpha", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "AI & templates", exact: true })
      .click();
    await expect(
      page.getByLabel("Accepted resume and cover letter JSON", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByLabel("Profile resume template", { exact: true }),
    ).toHaveValue("");
    // The test imports its own fixture HTML explicitly for each profile; production never seeds templates.
    for (const kind of ["resume", "cover"]) {
      await app.evaluate(({ app, dialog }, kind) => {
        const require = process.mainModule.require.bind(process.mainModule),
          fs = require("node:fs"),
          path = require("node:path");
        const file = path.join(
          app.getPath("userData"),
          kind + "-test-template.html",
        );
        fs.writeFileSync(
          file,
          "<html><body><h1>{{name}}</h1>" +
            (kind === "resume" ? "{{content}}" : "{{coverLetterBody}}") +
            "</body></html>",
        );
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
      }, kind);
      await page.evaluate(async (kind) => {
        const snapshot = await window.desktop.careerSnapshot();
        for (const p of snapshot.profiles) {
          const template = await window.desktop.careerImportHtml(p.id, kind);
          await window.desktop.careerSaveProfile({
            ...p,
            [kind === "resume"
              ? "defaultResumeTemplate"
              : "defaultCoverTemplate"]: template.id,
          });
        }
      }, kind);
    }
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Batch workspace", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Open profile Alpha", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open profile Beta", exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Select profile Alpha")).toBeChecked();
    await expect(page.getByLabel("Select profile Beta")).toBeChecked();
    await expect(page.getByLabel("Batch date", { exact: true })).toHaveValue(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Los_Angeles",
      }).format(new Date()),
    );
    const dateAutoSync = page.getByRole("checkbox", {
      name: "Sync when changing date",
      exact: true,
    });
    await expect(dateAutoSync).toBeChecked();
    await dateAutoSync.uncheck();
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            (await window.desktop.careerSnapshot()).config.syncOnDateChange,
        ),
      )
      .toBe(false);
    const beforeLocalDateChange = await app.evaluate(
      () => globalThis.sheetFixture.calls.length,
    );
    await page.getByLabel("Batch date", { exact: true }).fill("2025-01-01");
    await expect(page.getByLabel("Batch date", { exact: true })).toHaveValue(
      "2025-01-01",
    );
    expect(await app.evaluate(() => globalThis.sheetFixture.calls.length)).toBe(
      beforeLocalDateChange,
    );
    await dateAutoSync.check();
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            (await window.desktop.careerSnapshot()).config.syncOnDateChange,
        ),
      )
      .toBe(true);

    await expect(
      page.getByRole("button", { name: "Run complete workflow", exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Batch date", { exact: true }).fill("2026-10-24");
    await page
      .getByRole("button", { name: "Refresh selected date", exact: true })
      .click();
    await expect(page.locator(".native-job-table")).toHaveCount(1);
    const stackSort = page.getByRole("button", { name: "Sort by tech stack", exact: true });
    await expect(stackSort).toHaveAttribute("title", /A to Z/);
    await expect(stackSort.locator("svg")).toHaveCount(1);
    await stackSort.screenshot({
      path: path.join(root, "tech-stack-sort.png"),
    });

    await page
      .getByRole("button", { name: "Shared lists", exact: true })
      .click();
    const sharedTabs = page.getByRole("navigation", {
      name: "Shared settings tabs",
      exact: true,
    });
    await expect(sharedTabs.getByRole("button")).toHaveCount(3);
    await expect(
      page.getByLabel("Shared resume types", { exact: true }),
    ).toHaveCount(0);
    await sharedTabs
      .getByRole("button", { name: "URL cleaning rules", exact: true })
      .click();
    await expect(
      page.getByLabel("Common blacklist companies", { exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Remove URL parameter utm_*", exact: true })
      .click();
    await page
      .getByLabel("URL parameter rule", { exact: true })
      .fill("custom_tracking");
    await page
      .getByRole("button", { name: "Add parameter", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Save URL rules", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await window.desktop.careerUrlCleanerRules()).parameters.includes(
            "custom_tracking",
          ),
        ),
      )
      .toBe(true);
    await sharedTabs
      .getByRole("button", { name: "Common company restrictions", exact: true })
      .click();
    await expect(
      page.getByLabel("Enable shared blacklist editing", { exact: true }),
    ).not.toBeChecked();
    await sharedTabs
      .getByRole("button", { name: "URL cleaning rules", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Remove URL parameter utm_*",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Remove URL parameter custom_tracking",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByLabel("URL parameter rule", { exact: true }).fill("utm_*");
    await page
      .getByRole("button", { name: "Add parameter", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Save URL rules", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await window.desktop.careerUrlCleanerRules()).parameters.includes(
            "utm_*",
          ),
        ),
      )
      .toBe(true);
    await page
      .getByRole("region", { name: "URL cleaner settings", exact: true })
      .screenshot({ path: path.join(root, "url-cleaner.png") });
    await page
      .getByRole("button", { name: "Batch workspace", exact: true })
      .click();
    await page.getByLabel("Batch date", { exact: true }).fill("2026-10-24");
    await page.getByRole("button", { name: "Clean URLs", exact: true }).click();
    await expect
      .poll(() =>
        app.evaluate(() =>
          ["Alpha", "Beta"].every(
            (name) =>
              globalThis.sheetFixture.tables[name][name + " - Links"][2][4] ===
              "https://example.com/" + name,
          ),
        ),
      )
      .toBe(true);
    await expect(
      page.getByLabel("URL parameter rule", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Remove red rows from Sheets",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Run complete workflow", exact: true }),
    ).toHaveCSS("animation-name", "workflow-emphasis");
    await app.evaluate(async ({ clipboard }) => {
      await clipboard.writeText("https://example.com/new");
    });
    await page
      .getByRole("button", {
        name: "Copy clipboard to selected profiles",
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        app.evaluate(() =>
          ["Alpha", "Beta"].every((name) =>
            globalThis.sheetFixture.tables[name][name + " - Links"].some(
              (row) => row[4] === "https://example.com/new",
            ),
          ),
        ),
      )
      .toBe(true);
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await app.evaluate(async ({ clipboard }) => {
      await clipboard.writeText("https://example.com/new");
    });
    await page
      .getByRole("button", {
        name: "Copy clipboard to selected profiles",
        exact: true,
      })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect
      .poll(() =>
        app.evaluate(() =>
          ["Alpha", "Beta"].every(
            (name) =>
              globalThis.sheetFixture.tables[name][name + " - Links"].filter(
                (row) => row[4] === "https://example.com/new",
              ).length === 2,
          ),
        ),
      )
      .toBe(true);
    let remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"])
      expect(
        remote[name][name + " - Links"].some(
          (r) => r[4] === "https://example.com/new",
        ),
      ).toBe(true);
    await page
      .getByRole("button", { name: "Open profile Beta", exact: true })
      .click();
    await expect(page.getByLabel("Job date", { exact: true })).toHaveValue(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Los_Angeles",
      }).format(new Date()),
    );
    await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
    const selectAll = page
      .getByRole("checkbox", { name: "Select all filtered jobs", exact: true })
      .first();
    const statusCell = page.locator(".native-job-table td.career-job-status").first();
    const statusLines = statusCell.locator(".job-generation-step");
    await expect(statusLines).toHaveCount(2);
    await expect(statusLines.nth(0)).toContainText("Resume / cover letter");
    await expect(statusLines.nth(1)).toContainText("Salary");
    await expect(statusCell.locator("small")).toHaveCount(0);
    await selectAll.check();
    await expect(
      page.locator(
        ".native-job-table tbody input[type=checkbox]:not(:checked)",
      ),
    ).toHaveCount(0);
    await selectAll.uncheck();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Overview", exact: true })
      .click();
    await expect(page.locator(".native-overview")).toContainText("$0.10");
    await app.evaluate(() => {
      globalThis.sheetFixture.tables.Beta.Overview[3][1] = "$0.20";
    });
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Overview", exact: true })
      .click();
    await expect(page.locator(".native-overview")).toContainText("$0.20");
    // Switching profiles while Overview stays selected must read the new sheet,
    // including a fresh read when returning to a previously viewed profile.
    await app.evaluate(() => {
      globalThis.sheetFixture.tables.Alpha.Overview[3][1] = "$0.41";
      globalThis.sheetFixture.tables.Beta.Overview[3][1] = "$0.42";
    });
    await page.getByRole("button", { name: "Open profile Alpha", exact: true }).click();
    await expect(page.locator(".native-overview")).toContainText("$0.41");
    await page.getByRole("button", { name: "Open profile Beta", exact: true }).click();
    await expect(page.locator(".native-overview")).toContainText("$0.42");
    // Profile navigation resets the Links date to today; restore the fixture date
    // for the remaining loading/isolation checks.
    await page.getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true }).click();
    await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
    await page.getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Overview", exact: true }).click();
    await expect(page.locator(".native-overview")).toContainText("$0.42");

    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await app.evaluate(() => {
      globalThis.sheetFixture.tables.Beta.Overview[3][1] = "$0.30";
    });
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await expect(page.locator(".native-overview")).toContainText("$0.30");

    await app.evaluate(({ app }) => {
      globalThis.sheetFixture.delayOverview = true;
      globalThis.sheetFixture.overviewGate = new Promise((resolve) => {
        globalThis.sheetFixture.releaseOverview = resolve;
      });
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path");
      const { NativeCareerSheets } = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/nativeSheets.js",
        ),
      );
      const previousSync = NativeCareerSheets.prototype.syncDate;
      NativeCareerSheets.prototype.syncDate = async function (...args) {
        if (globalThis.sheetFixture.overviewGate)
          globalThis.sheetFixture.concurrentLinksRefresh = true;
        return previousSync.apply(this, args);
      };

      globalThis.sheetFixture.beforeRefresh =
        globalThis.sheetFixture.calls.length;
    });
    await page
      .getByRole("button", { name: "Refresh Overview", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toBeVisible();
    const loadingCard = page.locator(".career-loading-message");
    await expect(loadingCard).toBeInViewport();
    expect(
      await loadingCard.evaluate((card) => {
        const r = card.getBoundingClientRect();
        return card.contains(
          document.elementFromPoint(r.left + r.width / 2, r.top + 12),
        );
      }),
    ).toBe(true);
    await page.screenshot({ path: path.join(root, "sheet-loading.png") });

    await expect(
      page.getByRole("button", { name: "Open profile Alpha", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true })
      .click();
    await expect(page.locator(".native-job-table")).toBeVisible();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Refresh Links for 2026-10-24",
        exact: true,
      }),
    ).toBeEnabled();
    await page
      .getByRole("button", {
        name: "Refresh Links for 2026-10-24",
        exact: true,
      })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    expect(
      await app.evaluate(() => globalThis.sheetFixture.concurrentLinksRefresh),
    ).toBe(true);
    const refreshCalls = await app.evaluate(() => {
      globalThis.sheetFixture.delayOverview = false;
      globalThis.sheetFixture.releaseOverview();
      delete globalThis.sheetFixture.overviewGate;
      return globalThis.sheetFixture.calls.slice(
        globalThis.sheetFixture.beforeRefresh,
      );
    });
    expect(
      refreshCalls
        .filter((c) => c.url.includes("/values/"))
        .every((c) =>
          /'Overview'!|'Beta - Links'!|'Beta - Links - old'!/.test(
            decodeURIComponent(c.url),
          ),
        ),
    ).toBe(true);
    await page
      .getByRole("button", { name: "Shared lists", exact: true })
      .click();
    await expect(
      page.getByLabel("Common temporary blacklist companies", { exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("searchbox", {
        name: "Search Common blacklist companies",
        exact: true,
      }),
    ).toBeEnabled();
    await page
      .getByLabel("Enable shared blacklist editing", { exact: true })
      .check();
    await page
      .getByLabel("Common temporary blacklist companies", { exact: true })
      .fill("Temporary shared");
    await page
      .getByLabel("Common temporary blacklist companies", { exact: true })
      .press("Enter");
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .fill("Common Two");
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .press("Enter");
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .fill("Common One");
    await page
      .getByRole("button", {
        name: "Add to Common blacklist companies",
        exact: true,
      })
      .click();
    const commonEntries = page.getByRole("list", {
      name: "Common blacklist companies entries",
      exact: true,
    });
    await expect(commonEntries.locator("li > span")).toHaveText([
      "Common One",
      "Common Two",
    ]);
    const companySearch = page.getByRole("searchbox", {
      name: "Search Common blacklist companies",
      exact: true,
    });
    const callsBeforeCompanySearch = await app.evaluate(
      () => globalThis.sheetFixture.calls.length,
    );
    await companySearch.fill("tWo");
    await expect(commonEntries.locator("li > span")).toHaveText(["Common Two"]);
    await page
      .getByRole("button", {
        name: "Remove Common Two from Common blacklist companies",
        exact: true,
      })
      .click();
    await expect(
      page.getByText("No matching companies.", { exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .fill("Common Two");
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .press("Enter");
    await companySearch.fill("does-not-exist");
    await expect(commonEntries.getByRole("listitem")).toHaveCount(0);
    await companySearch.fill("");
    await expect(commonEntries.locator("li > span")).toHaveText([
      "Common One",
      "Common Two",
    ]);
    expect(await app.evaluate(() => globalThis.sheetFixture.calls.length)).toBe(
      callsBeforeCompanySearch,
    );
    await page
      .getByRole("region", {
        name: "Common blacklist companies list",
        exact: true,
      })
      .screenshot({ path: path.join(root, "blacklist-search.png") });

    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .fill("Common One");
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .press("Enter");
    await expect(commonEntries.getByRole("listitem")).toHaveCount(2);
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .fill("COMMON ONE");
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .press("Enter");
    await expect(commonEntries.getByRole("listitem")).toHaveCount(2);
    for (const name of ["A C", "AC"]) {
      await page
        .getByLabel("Common blacklist companies", { exact: true })
        .fill(name);
      await page
        .getByLabel("Common blacklist companies", { exact: true })
        .press("Enter");
    }
    await expect(commonEntries.getByRole("listitem")).toHaveCount(4);
    for (const name of ["A C", "AC"])
      await page
        .getByRole("button", {
          name: "Remove " + name + " from Common blacklist companies",
          exact: true,
        })
        .click();
    await expect(commonEntries.getByRole("listitem")).toHaveCount(2);
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .fill("Remove test");
    await page
      .getByLabel("Common blacklist companies", { exact: true })
      .press("Enter");
    await page
      .getByRole("button", {
        name: "Remove Remove test from Common blacklist companies",
        exact: true,
      })
      .click();
    await expect(commonEntries.getByRole("listitem")).toHaveCount(2);
    const dialogsBeforeSharedSave = dialogs.length;
    await app.evaluate(() => {
      globalThis.blacklistSaveGate = new Promise(resolve => { globalThis.releaseBlacklistSave = resolve; });
    });
    await page
      .getByRole("button", {
        name: "Save common blacklists to all profiles",
        exact: true,
      })
      .click();
    await page.getByRole("button", {name:"Shared choice catalogs",exact:true}).click();
    expect(dialogs.length).toBe(dialogsBeforeSharedSave);
    await app.evaluate(() => { globalThis.releaseBlacklistSave(); delete globalThis.blacklistSaveGate; });
    await page.getByRole("button", {name:"Common company restrictions",exact:true}).click();
    await expect(page.getByLabel("Enable shared blacklist editing",{exact:true})).toBeEnabled();
    await expect(page.getByLabel("Enable shared blacklist editing",{exact:true})).not.toBeChecked();

    await expect(
      page.getByRole("button", {
        name: "Save common blacklists to all profiles",
        exact: true,
      }),
    ).toBeDisabled();
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"]) {
      expect(remote[name][name + " - Blacklist"][2]).toEqual([
        "Common One",
        "Temporary shared",
        "Temp Co",
        "",
        "Python",
      ]);
      expect(remote[name][name + " - Blacklist"][3][0]).toBe("Common Two");
    }
    await page
      .getByRole("button", { name: "Open profile Beta", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Blacklist & eligibility", exact: true })
      .click();
    await expect(
      page.getByLabel("Common temporary companies in this sheet", {
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("checkbox", { name: ".NET", exact: true }),
    ).not.toBeChecked();
    await expect(
      page.getByRole("checkbox", { name: "PHP", exact: true }),
    ).not.toBeChecked();
    const beforeReopen = await app.evaluate(
      () => globalThis.sheetFixture.calls.length,
    );
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Blacklist & eligibility", exact: true })
      .click();
    await expect(
      page.getByRole("checkbox", { name: "Python", exact: true }),
    ).toBeChecked();
    expect(await app.evaluate(() => globalThis.sheetFixture.calls.length)).toBe(
      beforeReopen,
    );

    await expect(
      page.getByLabel("Profile blacklist companies", { exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Enable blacklist editing", { exact: true }).check();
    await page
      .getByRole("button", {
        name: "Remove Temp Co from Profile blacklist companies",
        exact: true,
      })
      .click();
    await page
      .getByLabel("Profile blacklist companies", { exact: true })
      .fill("Beta Blocked");
    await page
      .getByLabel("Profile blacklist companies", { exact: true })
      .press("Enter");

    await page
      .getByLabel("Profile blacklist companies", { exact: true })
      .fill("New profile company");
    await page
      .getByLabel("Profile blacklist companies", { exact: true })
      .press("Enter");
    await page.getByLabel("React", { exact: true }).check();
    const dialogsBeforeProfileSave = dialogs.length;
    await app.evaluate(() => {
      globalThis.blacklistSaveGate = new Promise(resolve => { globalThis.releaseBlacklistSave = resolve; });
    });
    await page
      .getByRole("button", {
        name: "Save blacklist to Google Sheets",
        exact: true,
      })
      .click();
    await page.getByRole("navigation", {name:"Google Sheet profile sections"})
      .getByRole("button", {name:"Overview",exact:true}).click();
    expect(dialogs.length).toBe(dialogsBeforeProfileSave);
    await app.evaluate(() => { globalThis.releaseBlacklistSave(); delete globalThis.blacklistSaveGate; });
    await expect.poll(() => app.evaluate(() => globalThis.sheetFixture.tables.Beta["Beta - Blacklist"][3]?.[2])).toBe("New profile company");
    await page.getByRole("navigation", {name:"Google Sheet profile sections"})
      .getByRole("button", {name:"Blacklist & eligibility",exact:true}).click();
    await expect(page.getByLabel("Enable blacklist editing",{exact:true})).not.toBeChecked();

    await expect(
      page.getByRole("button", {
        name: "Save blacklist to Google Sheets",
        exact: true,
      }),
    ).toBeDisabled();
    await expect
      .poll(() =>
        app.evaluate(
          () => globalThis.sheetFixture.tables.Beta["Beta - Blacklist"][3]?.[2],
        ),
      )
      .toBe("New profile company");
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(remote.Beta["Beta - Blacklist"][3][2]).toBe("New profile company");
    expect(remote.Beta["Beta - Blacklist"].slice(2).map((r) => r[4])).toContain(
      "React",
    );
    expect(remote.Alpha["Alpha - Blacklist"][2][4]).toBe("Python");
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Profile", exact: true })
      .click();
    await page.getByLabel("Enable profile editing", { exact: true }).check();
    await page
      .getByLabel("Email address", { exact: true })
      .fill("changed@example.com");
    await page.getByRole("button",{name:"Identity",exact:true}).click();
    await expect(page.getByLabel("Enable profile editing",{exact:true})).toBeChecked();
    await page.getByRole("button",{name:"Contact",exact:true}).click();
    await expect(page.getByLabel("Enable profile editing",{exact:true})).toBeChecked();
    await expect(page.getByLabel("Email address",{exact:true})).toHaveValue("changed@example.com");
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Save profile", exact: true }),
    ).toBeDisabled();
    await expect
      .poll(() =>
        app.evaluate(
          () => globalThis.sheetFixture.tables.Beta["Beta - Info"].find(row=>row[0]==="Email:")[1],
        ),
      )
      .toBe("changed@example.com");
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(remote.Beta["Beta - Info"].find(row=>row[0]==="Custom field:")[1]).toBe("Keep this value");
    for (const name of ["Alpha", "Beta"]) {
      await page
        .getByRole("button", { name: "Open profile " + name, exact: true })
        .click();
      await page
        .getByRole("navigation", { name: "Google Sheet profile sections" })
        .getByRole("button", { name: "Links", exact: true })
        .click();
      await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
      for (const label of [
        "Generate salaries",
        "Generate resumes & covers",
        "Run complete workflow",
        "Retry failed jobs",
      ])
        await expect(
          page.getByRole("button", { name: label, exact: true }),
        ).toBeVisible();

      if (name === "Beta") {
        await app.evaluate(async ({ clipboard }) => {
          await clipboard.writeText(
            [
              "1",
              "6/1/2026",
              "Untitled job",
              "To review",
              "https://example.com/beta-only",
            ].join("\t"),
          );
        });
        await page
          .getByRole("button", {
            name: "Copy clipboard for selected date",
            exact: true,
          })
          .click();
        await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
        await expect(
          page.locator("textarea[aria-label='Job links to Google Sheets']"),
        ).toHaveCount(0);
        const owned = await app.evaluate(() => globalThis.sheetFixture.tables);
        expect(
          owned.Beta["Beta - Links"].some(
            (row) => row[4] === "https://example.com/beta-only",
          ),
        ).toBe(true);
        expect(
          owned.Alpha["Alpha - Links"].some(
            (row) => row[4] === "https://example.com/beta-only",
          ),
        ).toBe(false);
        expect(
          owned.Beta["Beta - Links"].find(
            (row) => row[4] === "https://example.com/beta-only",
          )[8],
        ).toBe("");
        const copied = page
          .locator(".native-job-table tbody tr")
          .filter({ hasText: "https://example.com/beta-only" });
        const status = copied.getByRole("combobox", {
          name: /^Apply status for/,
        });
        await expect(status).toHaveValue("");
        const beforeStatus = await app.evaluate(
          () => globalThis.sheetFixture.calls.length,
        );
        await status.selectOption("Applied");
        await expect(status).toHaveValue("Applied");
        await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
        const statusCalls = await app.evaluate(
          (_electron, offset) => globalThis.sheetFixture.calls.slice(offset),
          beforeStatus,
        );
        const statusReads = statusCalls.filter((call) =>
          call.url.includes("/values/"),
        );
        expect(statusReads).toHaveLength(1);
        expect(decodeURIComponent(statusReads[0].url)).toMatch(/!B\d+:E\d+/);
        expect(
          statusCalls.filter((call) =>
            call.url.includes("/values:batchUpdate"),
          ),
        ).toHaveLength(1);
        await status.selectOption("");
        await expect(status).toHaveValue("");
        const type = copied.getByRole("combobox", { name: /^Resume type for/ });
        await type.selectOption("React");
        await expect(type).toHaveValue("React");
        const previousTheme = await page.evaluate(() => {
          const previous = document.documentElement.dataset.theme;
          document.documentElement.dataset.theme = "dark";
          return previous;
        });
        const contrast = await page
          .locator(".career-choice-select")
          .evaluateAll((selects) => {
            const luminance = (color) => {
              const rgb = color
                .match(/[\d.]+/g)
                .slice(0, 3)
                .map(Number)
                .map((c) => c / 255)
                .map((c) =>
                  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
                );
              return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
            };
            return Math.min(
              ...selects
                .flatMap((select) => [select, ...select.options])
                .map((element) => {
                  const css = getComputedStyle(element),
                    a = luminance(css.color),
                    b = luminance(css.backgroundColor);
                  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
                }),
            );
          });
        expect(contrast).toBeGreaterThanOrEqual(4.5);
        await page
          .locator(".native-job-table")
          .screenshot({ path: path.join(root, "job-choice-colors-dark.png") });
        await page.evaluate((theme) => {
          document.documentElement.dataset.theme = theme;
        }, previousTheme);

        const edited = await app.evaluate(() =>
          globalThis.sheetFixture.tables.Beta["Beta - Links"].find(
            (row) => row[4] === "https://example.com/beta-only",
          ),
        );
        expect(edited[1]).toBe("10/24/2026");
        expect(edited[6]).toBe("React");
        expect(edited[8]).toBe("");
        const original = page.locator(".native-job-table tbody tr").filter({
          has: page.getByText("https://example.com/Beta", { exact: true }),
        });
        await original
          .getByRole("combobox", { name: /^Apply status for/ })
          .selectOption("Applied");
        await expect(
          original.getByRole("combobox", { name: /^Apply status for/ }),
        ).toHaveValue("Applied");
        expect(
          await app.evaluate(
            () =>
              globalThis.sheetFixture.tables.Beta["Beta - Links"].find(
                (row) => row[4] === "https://example.com/Beta",
              )[5],
          ),
        ).toBe("Description");
        await app.evaluate(() =>
          globalThis.sheetFixture.transport.mutate("Beta", (tables) => {
            const row = tables["Beta - Links"].find(
              (r) => r[4] === "https://example.com/Beta",
            );
            row[9] = "Recruiter note from Sheets";
            row[7] = "JD: $150k?$190k; expected $175k";
          }),
        );
        await original
          .getByRole("button", { name: "View description / edit", exact: true })
          .click();
        const editDialog = page.getByRole("dialog", {
          name: "Edit Google Sheet job row",
          exact: true,
        });
        await expect(
          editDialog.getByLabel("Job comment", { exact: true }),
        ).toHaveValue("Recruiter note from Sheets");
        await expect(
          editDialog.getByLabel("Job salary expectation", { exact: true }),
        ).toHaveValue("JD: $150k?$190k; expected $175k");
        await editDialog
          .getByLabel("Job comment", { exact: true })
          .fill("Edited recruiter note");
        await editDialog
          .getByRole("button", {
            name: "Save row to Google Sheets",
            exact: true,
          })
          .click();
        await expect(editDialog).toHaveCount(0);
        await expect(original.locator(".career-job-comment")).toHaveText(
          "Edited recruiter note",
        );
        await expect(original.locator(".career-job-salary")).toHaveText(
          "JD: $150k?$190k; expected $175k",
        );
      }
      await page.getByLabel("Job date", { exact: true }).fill("2026-06-01");
      const dateStart = await app.evaluate(
        () => globalThis.sheetFixture.calls.length,
      );
      await page
        .getByRole("button", {
          name: "Refresh Links for 2026-06-01",
          exact: true,
        })
        .click();
      await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
      await expect(page.locator(".native-job-table tbody tr")).toHaveCount(1);
      const dateCalls = await app.evaluate(
        (_electron, start) => globalThis.sheetFixture.calls.slice(start),
        dateStart,
      );
      expect(
        dateCalls
          .filter(
            (c) =>
              c.url.includes("/values/") &&
              decodeURIComponent(c.url).includes(":O"),
          )
          .every((c) => /!A\d+:O\d+/.test(decodeURIComponent(c.url))),
      ).toBe(true);
      await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");

      await expect(page.locator(".native-red-row")).toHaveCount(1);
      await expect(page.locator(".native-red-row .native-red-tag")).toHaveText(
        "Red / struck through in Sheets",
      );
      await page
        .getByRole("button", {
          name: "Remove red rows from Sheets",
          exact: true,
        })
        .click();
      await expect(page.locator(".native-red-row")).toHaveCount(0);
    }
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"])
      expect(
        remote[name][name + " - Links"].some((r) => r[4]?.includes("/red-")),
      ).toBe(false);
    const removable = page
      .locator(".native-job-table tbody tr")
      .filter({ hasText: "https://example.com/beta-only" });
    await removable.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Delete selected jobs (1)", exact: true })
      .click();
    await expect(removable).toHaveCount(0);
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(
      remote.Beta["Beta - Links"].some(
        (r) => r[4] === "https://example.com/beta-only",
      ),
    ).toBe(false);
    expect(
      remote.Beta["Beta - Links"].some(
        (r) => r[4] === "https://example.com/Beta",
      ),
    ).toBe(true);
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
        return {
          status: "Done",
          data: {
            content:
              "- Built **verified Python APIs**.\n- Improved *reliability* with <u>testing</u>.",
            coverLetterBody:
              "Dear team, I build **Python APIs** with *care* and <u>testing</u>.",
          },
        };
      };
      CareerGoogle.prototype.validateFolder = async () => {
        throw Error("Drive must not be used for PDFs");
      };
      CareerGoogle.prototype.uploadPdf = async () => {
        throw Error("Drive upload must not be used");
      };
      const local = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/localOutput.js",
        ),
      );
      CareerGoogle.prototype.findSyncedPdf = async (_id, folders, name) => ({
        id: name,
        url:
          "https://drive.google.com/file/d/" +
          encodeURIComponent(name) +
          "/view",
      });
      const save = local.saveProfilePdf;
      local.saveProfilePdf = async (folder, profile, job, kind, bytes) => {
        const f = globalThis.generationFixture;
        f.uploads++;
        f.pdfs.push(bytes.subarray(0, 4).toString());
        if (f.uploads <= 8 && kind === "cover")
          throw Object.assign(new Error("Fixture transient local failure"), {
            code: "ETIMEDOUT",
          });
        return save(folder, profile, job, kind, bytes);
      };
    });
    await page
      .getByRole("button", { name: "Open profile Alpha", exact: true })
      .click();
    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path");
      const poe = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/poe.js",
        ),
      );
      poe.poeModels = async () => ["GPT-5", "Claude-Test", "Salary-Test"];
    });
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "AI & templates", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Load Poe text models", exact: true })
      .click();
    const modelCombo = page.getByRole("combobox", {
      name: "Profile generation model",
      exact: true,
    });
    await modelCombo.fill("claude");
    await expect(
      page.getByRole("option", { name: "Claude-Test", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: "GPT-5", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("option", { name: "Claude-Test", exact: true })
      .click();
    await expect(modelCombo).toHaveValue("Claude-Test");
    await modelCombo.fill("invented-model");
    await modelCombo.press("Tab");
    await expect(modelCombo).toHaveValue("Claude-Test");
    const promptFiles = page.locator(
      'input[type="file"][accept=".txt,text/plain"]',
    );
    await promptFiles.nth(0).setInputFiles({
      name: "resume.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Use verified facts and concise bullets."),
    });
    await expect(page.locator("textarea").nth(0)).toHaveValue(
      "Use verified facts and concise bullets.",
    );
    await promptFiles.nth(1).setInputFiles({
      name: "salary.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Prefer the exact posted annual USD salary."),
    });
    await expect(page.locator("textarea").nth(1)).toHaveValue(
      "Prefer the exact posted annual USD salary.",
    );
    await page
      .getByRole("button", { name: "Save generation settings", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await page.screenshot({
      path: path.join(root, "generation-settings.png"),
      fullPage: true,
    });
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true })
      .click();
    const snapshot = await page.evaluate(() =>
        window.desktop.careerBatchSnapshot(),
      ),
      profile = snapshot.profiles.find((p) => p.sheetId === "Alpha"),
      job = snapshot.applications.find(
        (a) => a.profileId === profile.id && a.company === "Alpha Co",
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
    const done = remote.Alpha["Alpha - Links"].find(
      (r) => r[4] === "https://example.com/Alpha",
    );
    expect(done[10]).toMatch(/^https:\/\/drive\.google\.com\//);
    expect(done[11]).toMatch(/^https:\/\/drive\.google\.com\//);
    expect(done[14]).toBe("Done");
    const localPdfs = await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        fs = require("node:fs"),
        path = require("node:path");
      return fs
        .readdirSync(path.join(app.getPath("userData"), "generated-pdfs"), {
          recursive: true,
        })
        .filter((name) => name.endsWith(".pdf"))
        .map((name) =>
          fs
            .readFileSync(
              path.join(app.getPath("userData"), "generated-pdfs", name),
            )
            .subarray(0, 4)
            .toString(),
        );
    });
    expect(localPdfs).toEqual(["%PDF", "%PDF"]);
    const htmlCopies = await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        fs = require("node:fs"),
        path = require("node:path");
      const folder = path.join(app.getPath("userData"), "generated-pdfs");
      return fs
        .readdirSync(folder, { recursive: true })
        .filter((name) => name.endsWith(".html"))
        .map((name) => ({
          pdf: fs.existsSync(
            path.join(folder, name.replace(/\.html$/, ".pdf")),
          ),
          html: fs.readFileSync(path.join(folder, name), "utf8"),
        }));
    });
    expect(htmlCopies).toHaveLength(2);
    expect(
      htmlCopies.every(
        (file) =>
          /<strong>/.test(file.html) &&
          /<em>/.test(file.html) &&
          /<u>testing<\/u>/.test(file.html),
      ),
    ).toBe(true);
    expect(
      htmlCopies.every((file) => file.pdf && /<html/i.test(file.html)),
    ).toBe(true);

    await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
    await app.evaluate(({ shell }) => {
      shell.openExternal = async (file) => {
        globalThis.openedPdf = file;
        return "";
      };
    });
    await page
      .getByRole("button", { name: "Open resume", exact: true })
      .click();
    const opened = await app.evaluate(() => globalThis.openedPdf);
    expect(opened).toMatch(/^https:\/\/drive\.google\.com\/file\/d\//);

    // Keep document generation pending while salary completes. Verify live app
    // results, independent buttons, and cancellation through the real IPC/UI.
    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path");
      const poe = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/poe.js",
        ),
      );
      poe.generateSalary = async () => {
        await new Promise((resolve) => {
          globalThis.releaseSalary = resolve;
        });
        return {
          min: 150000,
          max: 170000,
          period: "Annual",
          source: "Job description",
          explanation: "Fixture salary",
        };
      };
      poe.generateCareer = async (_key, _model, _profile, _job, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
    });
    await page
      .getByRole("button", { name: "Clear selection", exact: true })
      .click();
    await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
    await page.screenshot({
      path: path.join(root, "before-live.png"),
      fullPage: true,
    });
    const liveJob = page.locator(".native-job-table tbody tr").filter({
      has: page.locator('a[href="https://example.com/Alpha"]'),
    });
    await liveJob.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Generate salaries", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name: "Generate resumes & covers",
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Run complete workflow", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Clear salaries", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Batch workspace", exact: true })
      .click();
    await page.getByLabel("Batch date", { exact: true }).fill("2026-10-24");
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name: "Generate resumes & covers",
        exact: true,
      }),
    ).toBeEnabled();
    await page.getByLabel("Select profile Alpha", { exact: true }).uncheck();
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeEnabled();
    await page.getByLabel("Select profile Alpha", { exact: true }).check();
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Open profile Alpha", exact: true })
      .click();
    await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
    await liveJob.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Generate resumes & covers", exact: true })
      .click();
    await expect(liveJob).toContainText("Generating resume and cover letter");
    await app.evaluate(() => globalThis.releaseSalary());
    await expect(liveJob.locator(".career-job-salary")).toContainText("150");
    const duringGeneration = await app.evaluate(() =>
      globalThis.sheetFixture.tables.Alpha["Alpha - Links"].find(
        (row) => row[4] === "https://example.com/Alpha",
      ),
    );
    expect(duringGeneration[7]).toContain("150");
    // With only document generation pending, salary remains available in both views.
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Batch workspace", exact: true })
      .click();
    await page.getByLabel("Batch date", { exact: true }).fill("2026-10-24");
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", {
        name: "Generate resumes & covers",
        exact: true,
      }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Open profile Alpha", exact: true })
      .click();
    await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
    await liveJob.getByRole("checkbox").check();

    await page.screenshot({
      path: path.join(root, "live-generation.png"),
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Cancel generation", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.desktop.careerBatchSnapshot()).running,
        ),
      )
      .toBe(false);
    const cancelledQueue = await page.evaluate(() =>
      window.desktop.careerBatchSnapshot(),
    );
    expect(
      cancelledQueue.tasks.find(
        (t) => t.applicationId === job.id && t.action === "salary",
      ).state,
    ).toBe("Done");
    expect(
      cancelledQueue.tasks.find(
        (t) => t.applicationId === job.id && t.action === "tailor",
      ).state,
    ).toBe("Cancelled");

    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path"),
        poe = require(
          path.join(
            app.getAppPath(),
            "dist-electron/electron/features/career/poe.js",
          ),
        );
      const f = globalThis.sheetFixture;
      f.transport.mutate("Alpha", (tables) => {
        tables["Alpha - Links"].find(
          (row) => row[4] === "https://example.com/Alpha",
        )[7] = "";
      });
      poe.generateSalary = async () => ({
        min: 145000,
        max: 165000,
        period: "Annual",
        source: "Job description",
        explanation: "Regenerated after external clear",
      });
    });
    await page
      .getByRole("button", { name: "Generate salaries", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.desktop.careerBatchSnapshot()).running,
        ),
      )
      .toBe(false);
    await liveJob
      .getByRole("combobox", {
        name: "Apply status for Alpha Co Engineer",
        exact: true,
      })
      .selectOption("Applied");
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect(
      liveJob.getByRole("combobox", {
        name: "Apply status for Alpha Co Engineer",
        exact: true,
      }),
    ).toHaveValue("Applied");
    await page
      .getByRole("button", {
        name: "Clear all generation results",
        exact: true,
      })
      .click();
    await expect(liveJob.locator(".career-job-salary")).toHaveText("\u2014");
    const cleared = await page.evaluate(
      ({ pid, jid }) => window.desktop.careerReadApplication(pid, jid),
      { pid: profile.id, jid: job.id },
    );
    expect(cleared.resumeUrl).toBe("");
    expect(cleared.coverUrl).toBe("");
    expect(cleared.salaryMin).toBe(0);
    expect(cleared.processingStatus).toBe("Ready");
    const records = await app.evaluate(({ app }, jid) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path"),
        { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(
        path.join(app.getPath("userData"), "workspace.sqlite"),
      );
      try {
        return db
          .prepare(
            "SELECT count(*) AS n FROM career_documents WHERE application_id=?",
          )
          .get(jid).n;
      } finally {
        db.close();
      }
    }, job.id);
    expect(records).toBe(0);
    await page
      .getByRole("button", { name: "Open profile Beta", exact: true })
      .click();
    // Verify profile edits persist locally and enabled Info fields sync.
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Profile", exact: true })
      .click();
    await expect(page.getByLabel("Phone", { exact: true })).toBeDisabled();
    await page.getByLabel("Enable profile editing", { exact: true }).check();
    await page.getByLabel("Phone", { exact: true }).fill("555-0100");
    await page.getByLabel("Enable profile editing", { exact: true }).check();
    await page
      .getByLabel("Email address", { exact: true })
      .fill("profile@example.com");
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Save profile", exact: true }),
    ).toBeDisabled();
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(remote.Beta["Beta - Info"].find(row=>row[0]==="Email:")[1]).toBe("profile@example.com");
    expect(remote.Beta["Beta - Info"].find(row=>/^phone:?$/i.test(row[0]||""))[1]).toBe("555-0100");
    await page
      .getByRole("button", { name: "Shared lists", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Shared settings tabs", exact: true })
      .getByRole("button", { name: "Shared choice catalogs", exact: true })
      .click();
    const types = page.getByLabel("Shared resume types", { exact: true });
    await expect(
      page.getByLabel("Common blacklist companies", { exact: true }),
    ).toHaveCount(0);
    await page
      .getByLabel("Enable shared catalog editing", { exact: true })
      .check();
    await types.fill((await types.inputValue()) + "\nRust");
    const statuses = page.getByLabel("Shared apply statuses", { exact: true });
    await statuses.fill((await statuses.inputValue()) + "\nCallback");
    await page
      .getByRole("button", { name: "Save shared choices", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Open profile Beta", exact: true })
      .click();
    await page.getByRole("button", { name: "Options", exact: true }).click();
    await expect(
      page.getByRole("checkbox", { name: "Callback", exact: true }),
    ).not.toBeChecked();
    await page.getByLabel("Enable profile editing", { exact: true }).check();
    await page.getByRole("checkbox", { name: "Callback", exact: true }).check();
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Save profile", exact: true }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Identity", exact: true }).click();
    const regeneratePassword = page.getByRole("button", {
      name: "Regenerate application password",
      exact: true,
    });
    await expect(regeneratePassword).toBeDisabled();

    await expect(page.getByLabel("Sex", { exact: true })).toHaveValue("Male");
    await expect(page.getByLabel("Ethnicity", { exact: true })).toHaveValue(
      "East Asian",
    );
    await expect(page.getByLabel("Work Authorization", { exact: true })).toHaveValue("US Citizen");
    for (const choice of ["East Asian", "South Asian", "Southeast Asian", "Central Asian", "West Asian"])
      await expect(page.getByLabel("Ethnicity", { exact: true }).getByRole("option", {name:choice,exact:true})).toHaveCount(1);
    const citizenBox=await page.getByLabel("Work Authorization", {exact:true}).boundingBox();
    const mvrBox=await page.getByLabel("MVR information", {exact:true}).boundingBox();
    expect(citizenBox.y).toBeLessThan(mvrBox.y);
    await page.screenshot({path:path.join(root,"identity-citizenship-ethnicity.png"),fullPage:true});
    await expect(
      page.getByLabel("Date of birth", { exact: true }),
    ).toHaveAttribute("type", "date");
    await expect(
      page.getByRole("checkbox", { name: "Show private values", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("checkbox", { name: "Show private values", exact: true })
      .check();
    await expect(page.getByLabel("SSN", { exact: true })).toBeDisabled();
    await expect(page.getByLabel("SSN", { exact: true })).toHaveAttribute(
      "type",
      "text",
    );
    await page
      .getByRole("checkbox", { name: "Show private values", exact: true })
      .uncheck();

    await expect(
      page.getByLabel("Enable profile editing", { exact: true }),
    ).not.toBeChecked();
    await page.getByLabel("Enable profile editing", { exact: true }).check();
    await regeneratePassword.click();
    const applicationPassword = page.getByLabel("Application password", {
      exact: true,
    });
    await expect(applicationPassword).toHaveAttribute("type", "password");
    await expect
      .poll(() => applicationPassword.inputValue())
      .toMatch(/^(?!.*(.)\1\1)(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])(?=.*[@$!%*?&_#])[A-Za-z0-9@$!%*?&_#]{18}$/);
    const firstPassword = await applicationPassword.inputValue();
    await regeneratePassword.click();
    await expect
      .poll(() => applicationPassword.inputValue())
      .not.toBe(firstPassword);
    const generatedApplicationPassword = await applicationPassword.inputValue();
    const passwordInputBox=await applicationPassword.boundingBox(),passwordButtonBox=await regeneratePassword.boundingBox();
    expect(passwordButtonBox.x).toBeGreaterThanOrEqual(passwordInputBox.x+passwordInputBox.width-1);
    expect(Math.abs(passwordButtonBox.y+passwordButtonBox.height/2-passwordInputBox.y-passwordInputBox.height/2)).toBeLessThan(3);
    await page
      .locator(".career-password-field")
      .screenshot({ path: path.join(root, "application-password.png") });
    await page.getByLabel("Date of birth", { exact: true }).fill("1990-08-15");
    await expect(page.getByLabel("MVR information",{exact:true})).toHaveJSProperty("tagName","TEXTAREA");
    await page.getByLabel("MVR information",{exact:true}).fill("First line\nSecond line");
    const birthdayBox=await page.getByLabel("Date of birth",{exact:true}).boundingBox(),birthdayCheckBox=await page.getByRole("checkbox",{name:"Sync birthday as MM/DD only",exact:true}).boundingBox();
    expect(birthdayCheckBox.x).toBeGreaterThan(birthdayBox.x+birthdayBox.width);
    expect(Math.abs(birthdayCheckBox.y+birthdayCheckBox.height/2-birthdayBox.y-birthdayBox.height/2)).toBeLessThan(4);
    await page.getByLabel("SSN", { exact: true }).fill("123451234");
    await expect(
      page.getByText("Last four digits: 1234", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Save profile", exact: true }),
    ).toBeDisabled();
    const privateSnapshot = await page.evaluate(async () => {
      const s = await window.desktop.careerSnapshot();
      const p = s.profiles.find((p) => p.sheetId === "Beta");
      return window.desktop.careerReadPrivate(p.id);
    });
    expect(privateSnapshot.ssn).toBe("123451234");
    expect(privateSnapshot.dob).toBe("1990-08-15");
    expect(privateSnapshot.applicationPassword).toBe(
      generatedApplicationPassword,
    );
    remote = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(remote.Beta["Beta - Info"].find((row) => row[0] === "SSN:")[1]).toBe(
      "1234",
    );
    expect(remote.Beta["Beta - Info"].find((row) => row[0] === "DOB:")[1]).toBe(
      "08/15",
    );
    await page.getByLabel("Enable profile editing",{exact:true}).check();
    await page
      .getByRole("checkbox",{name:"Sync birthday as MM/DD only",exact:true})
      .uncheck();
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect
      .poll(() =>
        app.evaluate(
          () =>
            globalThis.sheetFixture.tables.Beta["Beta - Info"].find(
              (row) => row[0] === "DOB:",
            )[1],
        ),
      )
      .toBe("1990-08-15");
    await page.getByLabel("Enable profile editing",{exact:true}).check();
    await page
      .getByRole("checkbox",{name:"Sync birthday as MM/DD only",exact:true})
      .check();
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect
      .poll(() =>
        app.evaluate(
          () =>
            globalThis.sheetFixture.tables.Beta["Beta - Info"].find(
              (row) => row[0] === "DOB:",
            )[1],
        ),
      )
      .toBe("08/15");
    await page
      .getByRole("button", { name: "Dismiss notice", exact: true })
      .evaluateAll((buttons) => buttons.forEach((b) => b.click()));
    await page.screenshot({
      path: path.join(root, "profile.png"),
      fullPage: true,
    });
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", {
        name: "Template fields for this profile",
        exact: true,
      })
      .click();
    await expect(
      page.getByLabel("Template value for today", { exact: true }),
    ).toHaveAttribute("readonly", "");
    await expect(
      page.getByLabel("Template value for email", { exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Enable profile editing", { exact: true }).check();
    await page
      .getByLabel("Template value for fullName", { exact: true })
      .fill("Custom display name");
    await page
      .getByRole("button", { name: "Add template field", exact: true })
      .click();
    await page
      .getByLabel("Template field key 2", { exact: true })
      .fill("letterHeading");
    await page
      .getByLabel("Template field value 2", { exact: true })
      .fill("Profile-specific letter heading");
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            (await window.desktop.careerSnapshot()).profiles.find(
              (p) => p.sheetId === "Beta",
            ).templateFields,
        ),
      )
      .toEqual([
        { key: "fullName", value: "Custom display name" },
        { key: "letterHeading", value: "Profile-specific letter heading" },
      ]);
    await expect(page.getByRole("navigation", { name: "Profile details", exact: true })).toHaveCount(0);
    await page.getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Profile", exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Profile details", exact: true })
      .getByRole("button", { name: "Template fields", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Contact", exact: true }).click();
    await expect(
      page.getByLabel("Enable profile editing", { exact: true }),
    ).not.toBeChecked();
    await page.getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Template fields for this profile", exact: true }).click();
    await expect(
      page.getByLabel("Template field value 2", { exact: true }),
    ).toHaveValue("Profile-specific letter heading");
    await expect(
      page.getByLabel("Template field value 2", { exact: true }),
    ).toBeDisabled();
    await app.evaluate(async ({ app, BrowserWindow, dialog }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        fs = require("node:fs"),
        path = require("node:path");
      const folder = path.join(app.getPath("userData"), "source-documents");
      fs.mkdirSync(folder, { recursive: true });
      fs.mkdirSync(path.join(folder, "Profile_files"), { recursive: true });
      const svg =
        "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'><image href='sample.png'/><text fill='rgba(255,255,255,0.6)'>icon</text></svg>";
      fs.writeFileSync(
        path.join(folder, "Profile_files", "style.css"),
        `:root{--icon:url("${svg}")} h1{color:rgb(18,52,86);font-size:32px} body{background:#f0f5fa;padding:30px;font-family:Arial}`,
      );
      const html = path.join(folder, "Profile.html"),
        pdf = path.join(folder, "Resume.pdf");
      fs.writeFileSync(
        html,
        '<link rel="stylesheet" href="Profile_files/style.css"><h1>Saved profile</h1><p>Experience from HTML</p><script>throw Error("must not run")</script>',
      );
      const pdfWindow = new BrowserWindow({
        show: false,
        webPreferences: { sandbox: true },
      });
      try {
        await pdfWindow.loadURL(
          "data:text/html,<h1>Resume PDF preview</h1><p>PDF profile facts</p>",
        );
        fs.writeFileSync(pdf, await pdfWindow.webContents.printToPDF({}));
      } finally {
        pdfWindow.destroy();
      }
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [html, pdf],
      });
    });
    await page.getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Profile", exact: true }).click();
    await page.getByRole("button", { name: "Documents", exact: true }).click();
    await page.getByLabel("Enable profile editing", { exact: true }).check();
    await page
      .getByRole("button", { name: "Add HTML / PDF files", exact: true })
      .click();
    const sources = page.getByRole("tablist", {
      name: "Saved profile documents",
    });
    await expect(
      sources.getByRole("tab", { name: "Profile HTML", exact: true }),
    ).toBeVisible();
    await expect(
      sources.getByRole("tab", { name: "Resume PDF", exact: true }),
    ).toBeVisible();
    const preview = page.frameLocator(
      'iframe[title="Profile document preview"]',
    );
    await expect(
      preview.getByRole("heading", { name: "Saved profile" }),
    ).toHaveCSS("color", "rgb(18, 52, 86)");
    await page.screenshot({
      path: path.join(root, "profile-html.png"),
      fullPage: true,
    });
    const sourceName = page.getByLabel("Profile document name", {
      exact: true,
    });
    await sourceName.fill("Professional profile");
    await sourceName.press("Tab");
    await expect(
      sources.getByRole("tab", {
        name: "Professional profile HTML",
        exact: true,
      }),
    ).toBeVisible();
    await sources.getByRole("tab", { name: "Resume PDF", exact: true }).click();
    await expect(
      page.locator('iframe[title="Profile document preview"]'),
    ).toHaveAttribute("src", /^profiledoc:/);
    await expect
      .poll(() =>
        app.evaluate(async ({ webContents }) => {
          const frame = webContents
            .getAllWebContents()
            .flatMap((wc) => wc.mainFrame.framesInSubtree)
            .find((f) => f.url.startsWith("chrome-extension://"));
          return frame
            ? frame.executeJavaScript(
                "!!document.querySelector('pdf-viewer')?.shadowRoot?.querySelector('viewer-toolbar')",
              )
            : false;
        }),
      )
      .toBe(true);
    await page.screenshot({
      path: path.join(root, "profile-pdf.png"),
      fullPage: true,
    });
    await sources
      .getByRole("tab", { name: "Professional profile HTML", exact: true })
      .click();
    await expect(
      preview.getByRole("heading", { name: "Saved profile" }),
    ).toBeVisible();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Google", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Replace JSON key",
        exact: true,
      }),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(root, "google-settings.png"),
      fullPage: true,
    });
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "AI", exact: true })
      .click();
    const settingsGap = await page
      .locator(".settings-panel-stack")
      .evaluate((panel) => {
        const cards = panel.querySelectorAll(":scope > .card");
        return (
          cards[1].getBoundingClientRect().top -
          cards[0].getBoundingClientRect().bottom
        );
      });
    expect(settingsGap).toBeGreaterThanOrEqual(20);
    await page.screenshot({
      path: path.join(root, "ai-settings.png"),
      fullPage: true,
    });

    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Batch workspace", exact: true })
      .click();
    await expect(page.getByLabel("Batch date", { exact: true })).toBeVisible();
    await page.getByLabel("Batch date", { exact: true }).fill("2026-10-24");
    await expect(page.locator(".native-job-table")).toHaveCount(1);
    await page.screenshot({
      path: path.join(root, "native-sheets.png"),
      fullPage: true,
    });
    expect(errors).toEqual([]);
    const calls = await app.evaluate(() => globalThis.sheetFixture.calls);
    const insertCalls = calls.filter((c) =>
      c.body?.requests?.some((r) => r.insertDimension),
    );
    expect(insertCalls.length).toBeGreaterThanOrEqual(2);
    for (const call of insertCalls) {
      const rowsWritten = call.body.requests
        .filter((r) => r.updateCells?.rows?.[0]?.values?.length === 15)
        .reduce((sum, r) => sum + r.updateCells.rows.length, 0);
      for (const request of call.body.requests.filter((r) => r.insertDimension))
        expect(
          request.insertDimension.range.endIndex -
            request.insertDimension.range.startIndex,
        ).toBeLessThanOrEqual(rowsWritten);
    }
    expect(
      calls
        .filter(
          (c) =>
            c.url.includes(":batchUpdate") &&
            !c.url.includes("/values:batchUpdate"),
        )
        .every((c) =>
          c.body.requests.every(
            (r) =>
              r.deleteDimension ||
              r.copyPaste ||
              r.appendDimension ||
              r.insertDimension ||
              r.updateCells ||
              r.repeatCell,
          ),
        ),
    ).toBe(true);
    const bidAndGeneration = await page.evaluate(async () => {
      const s = await window.desktop.careerSnapshot();
      await window.desktop.careerRefreshTab(
        s.profiles.find((p) => p.sheetId === "Alpha").id,
        "Info",
      );
      return window.desktop.careerSnapshot();
    });
    const alphaPrompts = bidAndGeneration.profiles.find(
      (p) => p.sheetId === "Alpha",
    );
    expect(alphaPrompts.tailoringPrompt).toBe(
      "Use verified facts and concise bullets.",
    );
    expect(alphaPrompts.bidPrompt).toBe("Use verified facts only.");
    // Auto workflow after clipboard copy processes unfinished jobs across the copied date.
    const untouchedBefore = await app.evaluate(
      () =>
        globalThis.sheetFixture.tables.Alpha["Alpha - Links"].find(
          (row) => row[4] === "https://example.com/Alpha",
        ).slice(10, 12),
    );
    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path");
      const poe = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/poe.js",
        ),
      );
      poe.generateSalary = async () => ({
        min: 140000,
        max: 170000,
        period: "Annual",
        source: "Job description",
        explanation: "Auto workflow fixture",
      });
      poe.generateCareer = async () => ({
        status: "Done",
        data: {
          content: "Verified Python APIs.",
          coverLetterBody: "Dear team, I build verified APIs.",
        },
      });
      const { CareerGoogle } = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/google.js",
        ),
      );
      const previous = CareerGoogle.prototype.request;
      CareerGoogle.prototype.request = async function (...args) {
        const result = await previous.apply(this, args);
        for (const file of Object.values(
          globalThis.sheetFixture.transport.files,
        ))
          for (const title of Object.keys(file.tables)) {
            if (!title.endsWith(" - Links")) continue;
            file.tables[title].forEach((row, index) => {
              if (row[4] === "https://example.com/auto-red")
                file.red[title].add(index + 1);
            });
          }
        return result;
      };
    });
    await app.evaluate(async ({ clipboard }) => {
      await clipboard.writeText(
        [
          [
            1,
            "6/1/2026",
            "Auto React",
            "Auto React Co",
            "https://example.com/auto-react",
            "Actual job description",
            "React",
          ].join("\t"),
          [
            2,
            "6/1/2026",
            "Auto Python",
            "Auto Python Co",
            "https://example.com/auto-python",
            "Actual job description",
            "Python",
          ].join("\t"),
          [
            3,
            "6/1/2026",
            "Auto Red",
            "Auto Red Co",
            "https://example.com/auto-red",
            "Actual job description",
            "Python",
          ].join("\t"),
        ].join("\n"),
      );
    });
    await page
      .getByRole("checkbox", {
        name: "Run complete workflow for this date after clipboard copying",
        exact: true,
      })
      .check();
    await page
      .getByRole("button", {
        name: "Copy clipboard to selected profiles",
        exact: true,
      })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => (await window.desktop.careerBatchSnapshot()).running,
          ),
        { timeout: 30000 },
      )
      .toBe(false);
    let automatic = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"]) {
      const rows = automatic[name][name + " - Links"];
      expect(
        rows.some((row) => row[4] === "https://example.com/auto-red"),
      ).toBe(false);
      for (const url of [
        "https://example.com/auto-react",
        "https://example.com/auto-python",
      ]) {
        const row = rows.find((row) => row[4] === url);
        expect(row[7]).toContain("140");
        expect(row[10]).toMatch(/^https:\/\/drive\.google\.com\//);
        expect(row[11]).toMatch(/^https:\/\/drive\.google\.com\//);
        expect(row[14]).toBe("Done");
      }
    }
    const queuedScope = await app.evaluate(() => ({ allForDate: globalThis.lastStartedBatch[3].allForDate, onlyMissingOrFailed: globalThis.lastStartedBatch[3].onlyMissingOrFailed, selectedJobs: globalThis.lastStartedBatch[2] }));
    expect(queuedScope.allForDate).toBe(true);
    expect(queuedScope.onlyMissingOrFailed).toBe(true);
    expect(queuedScope.selectedJobs == null).toBe(true);
    const existingAfter = automatic.Alpha["Alpha - Links"].find(row => row[4] === "https://example.com/Alpha");
    if (existingAfter) {
      if (untouchedBefore.every(Boolean)) expect(existingAfter.slice(10, 12)).toEqual(untouchedBefore);
      else {
        expect(existingAfter[10]).toMatch(/^https:\/\/drive\.google\.com\//);
        expect(existingAfter[11]).toMatch(/^https:\/\/drive\.google\.com\//);
      }
    }
    await page
      .getByRole("button", { name: "Sort by tech stack", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    automatic = await app.evaluate(() => globalThis.sheetFixture.tables);
    for (const name of ["Alpha", "Beta"]) {
      const stacks = automatic[name][name + " - Links"]
        .filter((row) => row[1] === "10/24/2026" && row[4])
        .map((row) => row[6] || "");
      expect(stacks).toEqual([...stacks].sort((a, b) => a.localeCompare(b)));
    }
    await expect(page.getByRole("combobox",{name:"Tech stack sort direction",exact:true})).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Sort by tech stack",exact:true})).toHaveAttribute("title",/Z to A/);
    await page.getByRole("button",{name:"Sort by tech stack",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    automatic=await app.evaluate(()=>globalThis.sheetFixture.tables);
    for(const name of ["Alpha","Beta"]){const stacks=automatic[name][name+" - Links"].filter(row=>row[1]==="10/24/2026"&&row[4]).map(row=>row[6]||"");expect(stacks).toEqual([...stacks].sort((a,b)=>b.localeCompare(a)));}
    await page.screenshot({
      path: path.join(root, "automatic-workflow.png"),
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Open profile Alpha", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true })
      .click();
    await page.getByLabel("Job date", { exact: true }).fill("2026-10-24");
    await page
      .getByRole("checkbox", {
        name: "Run complete workflow for this date after clipboard copying",
        exact: true,
      })
      .check();
    await app.evaluate(async ({ clipboard }) => {
      await clipboard.writeText(
        [
          1,
          "10/24/2026",
          "Auto profile",
          "Auto Profile Co",
          "https://example.com/auto-profile",
          "Actual description",
          "Python",
        ].join("\t"),
      );
    });
    await page
      .getByRole("button", {
        name: "Copy clipboard for selected date",
        exact: true,
      })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => (await window.desktop.careerBatchSnapshot()).running,
          ),
        { timeout: 30000 },
      )
      .toBe(false);
    automatic = await app.evaluate(() => globalThis.sheetFixture.tables);
    expect(
      automatic.Alpha["Alpha - Links"].find(
        (row) => row[4] === "https://example.com/auto-profile",
      )[14],
    ).toBe("Done");
    expect(
      automatic.Beta["Beta - Links"].some(
        (row) => row[4] === "https://example.com/auto-profile",
      ),
    ).toBe(false);
    const savedCopy = await page.evaluate(() =>
      window.desktop.careerSnapshot(),
    );
    expect(savedCopy.config.batchAutoWorkflowAfterCopy).toBe(true);
    expect(
      savedCopy.profiles.find((p) => p.sheetId === "Alpha")
        .autoWorkflowAfterCopy,
    ).toBe(true);
    expect(
      savedCopy.profiles.find((p) => p.sheetId === "Beta")
        .autoWorkflowAfterCopy,
    ).toBe(false);
    await page
      .getByRole("button", { name: "Open profile Beta", exact: true })
      .click();
    await expect(
      page.getByRole("checkbox", {
        name: "Run complete workflow for this date after clipboard copying",
        exact: true,
      }),
    ).not.toBeChecked();
    await page
      .getByRole("button", { name: "Open profile Alpha", exact: true })
      .click();
    await expect(
      page.getByRole("checkbox", {
        name: "Run complete workflow for this date after clipboard copying",
        exact: true,
      }),
    ).toBeChecked();
    await page
      .getByRole("button", { name: "Batch workspace", exact: true })
      .click();
    await expect(
      page.getByRole("checkbox", {
        name: "Run complete workflow for this date after clipboard copying",
        exact: true,
      }),
    ).toBeChecked();
    // Verify terminal AI mismatches sync to column O and can be removed manually or by the workflow.
    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path");
      const poe = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/poe.js",
        ),
      );
      const { CareerNotValidError } = require(
        path.join(
          app.getAppPath(),
          "dist-electron/electron/features/career/generationControl.js",
        ),
      );
      globalThis.invalidGenerations = 0;
      poe.generateCareer = async () => {
        globalThis.invalidGenerations++;
        throw new CareerNotValidError("Wrong profile for this posting");
      };
    });
    const addInvalid = async (suffix) =>
      page.evaluate(async (suffix) => {
        const snapshot = await window.desktop.careerSnapshot();
        const p = snapshot.profiles.find((p) => p.sheetId === "Alpha");
        const link = "https://example.com/invalid-" + suffix;
        await window.desktop.careerBatchImport(
          [p.id],
          [
            "2026-10-24",
            "Unsuitable job",
            "Unsuitable company",
            link,
            "Actual job text",
            "Python",
          ].join("\t"),
          "",
          "2026-10-24",
        );
        const s = await window.desktop.careerSnapshot(p.id);
        return {
          profile: p.id,
          job: s.applications.find((a) => a.url === link).id,
          link,
        };
      }, suffix);
    const rejected = await addInvalid("manual");
    await page.evaluate(
      ({ profile, job }) =>
        window.desktop.careerBatchStart("tailor", [profile], [job]),
      rejected,
    );
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.desktop.careerBatchSnapshot()).running,
        ),
      )
      .toBe(false);
    await expect
      .poll(() =>
        app.evaluate(
          () =>
            globalThis.sheetFixture.tables.Alpha["Alpha - Links"].find(
              (row) => row[4] === "https://example.com/invalid-manual",
            )[14],
        ),
      )
      .toBe("Not Valid");
    expect(await app.evaluate(() => globalThis.invalidGenerations)).toBe(1);
    for (const kind of ["salary", "documents"]) {
      await page.evaluate(
        ({ profile, job, kind }) =>
          window.desktop.careerClearGenerated([profile], [job], kind),
        { ...rejected, kind },
      );
      const cleared = await page.evaluate(
        async ({ profile, job }) =>
          (await window.desktop.careerSnapshot(profile)).applications.find(
            (a) => a.id === job,
          ),
        rejected,
      );
      expect(cleared.processingStatus).toBe("Ready");
      expect(cleared.error).toBe("");
      expect(
        await app.evaluate(
          () =>
            globalThis.sheetFixture.tables.Alpha["Alpha - Links"].find(
              (row) => row[4] === "https://example.com/invalid-manual",
            )[14],
        ),
      ).toBe("Ready");
      await page.evaluate(
        ({ profile, job }) =>
          window.desktop.careerBatchStart("tailor", [profile], [job]),
        rejected,
      );
      await expect
        .poll(() =>
          page.evaluate(
            async () => (await window.desktop.careerBatchSnapshot()).running,
          ),
        )
        .toBe(false);
      expect(
        (
          await page.evaluate(
            async ({ profile, job }) =>
              (await window.desktop.careerSnapshot(profile)).applications.find(
                (a) => a.id === job,
              ),
            rejected,
          )
        ).processingStatus,
      ).toBe("Not Valid");
    }
    const removedInvalid = await page.evaluate(
      ({ profile, job }) =>
        window.desktop.careerRemoveNotValid([profile], [job]),
      rejected,
    );
    expect(removedInvalid[0].message).toContain("1 Not Valid jobs removed");
    const workflowRejected = await addInvalid("workflow");
    await page.evaluate(
      ({ profile, job }) =>
        window.desktop.careerBatchStart("workflow", [profile], [job], {
          date: "2026-10-24",
        }),
      workflowRejected,
    );
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.desktop.careerBatchSnapshot()).running,
        ), {timeout:15000},
      )
      .toBe(false);
    expect(await app.evaluate(() => globalThis.invalidGenerations)).toBe(4);
    expect(
      await app.evaluate(() =>
        globalThis.sheetFixture.tables.Alpha["Alpha - Links"].some((row) =>
          String(row[4] || "").includes("/invalid-"),
        ),
      ),
    ).toBe(false);
    await page
      .getByRole("button", { name: "Open profile Alpha", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "AI & templates", exact: true })
      .click();
    await app.evaluate(({ app, dialog }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path");
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [
          path.join(app.getAppPath(), "docs/profiles/aaron/resume.html"),
        ],
      });
    });
    await page
      .getByRole("button", { name: "Import resume HTML", exact: true })
      .click();
    await expect(
      page.getByLabel("Accepted resume and cover letter JSON", { exact: true }),
    ).toHaveValue(/"observeAiInvestigationAchievements"/);
    const accepted = JSON.parse(
      await page
        .getByLabel("Accepted resume and cover letter JSON", { exact: true })
        .inputValue(),
    );
    expect(typeof accepted.data.observeAiInvestigationTechnologies).toBe(
      "string",
    );
    expect(accepted.data.coverLetterBody).toBeTruthy();
    await page
      .getByRole("button", { name: "Save generation settings", exact: true })
      .click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Dismiss notice", exact: true })
      .evaluateAll((buttons) => buttons.forEach((button) => button.click()));
    await page.evaluate(() => window.scrollTo(0, 0));
    const settingsBox = await page.locator(".career-ai-settings").boundingBox();
    const jsonBox = await page.locator(".career-ai-json").boundingBox();
    expect(jsonBox.x).toBeGreaterThan(settingsBox.x + settingsBox.width);
    expect(Math.abs(jsonBox.y - settingsBox.y)).toBeLessThan(3);
    await page.screenshot({
      path: path.join(root, "accepted-template-json.png"),
      fullPage: true,
    });
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Logs", exact: true })
      .click();
    const responseToggle = page.getByRole("checkbox", {
      name: "Log AI responses",
      exact: true,
    });
    await expect(responseToggle).not.toBeChecked();
    await responseToggle.check();
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            (await window.desktop.bootstrap()).settings.logAiResponses,
        ),
      )
      .toBe(true);
    await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        path = require("node:path"),
        base = app.getAppPath();
      const poe = require(
          path.join(base, "dist-electron/electron/features/career/poe.js"),
        ),
        { CareerModelOutputError } = require(
          path.join(
            base,
            "dist-electron/electron/features/career/generationControl.js",
          ),
        );
      globalThis.previousResponseFetch = globalThis.fetch;
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({
            id: "logged-provider-reply",
            usage: { total_tokens: 99 },
            choices: [
              {
                message: {
                  content:
                    '{"status":"Done","data":{"summary":"AI_LOG_RAW_RESPONSE"}}',
                },
              },
            ],
          }),
        );
      poe.generateCareer = async () => {
        await poe.apiJson("https://api.poe.com/v1/chat/completions", {});
        throw new CareerModelOutputError(
          "Missing template field in logging test",
        );
      };
    });
    const loggedJob = await addInvalid("logged-response");
    await page.evaluate(
      ({ profile, job }) =>
        window.desktop.careerBatchStart("tailor", [profile], [job]),
      loggedJob,
    );
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.desktop.careerBatchSnapshot()).running,
        ),
      )
      .toBe(false);
    await expect(page.locator(".log-view")).toContainText(
      "AI_LOG_RAW_RESPONSE",
    );
    await expect(page.locator(".log-view")).toContainText("attempt 4");
    await page.screenshot({ path: path.join(root, "ai-response-logging.png") });
    const responseEntries = await app.evaluate(({ app }) => {
      const require = process.mainModule.require.bind(process.mainModule),
        fs = require("node:fs"),
        path = require("node:path");
      return fs
        .readFileSync(
          path.join(app.getPath("userData"), "logs", "ai-responses.jsonl"),
          "utf8",
        )
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    });
    expect(responseEntries).toHaveLength(4);
    expect(responseEntries[0].response.usage.total_tokens).toBe(99);
    await responseToggle.uncheck();
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            (await window.desktop.bootstrap()).settings.logAiResponses,
        ),
      )
      .toBe(false);
    await expect(
      page.getByRole("button", { name: /View AI response/ }),
    ).toHaveCount(0);
    await app.evaluate(() => {
      globalThis.fetch = globalThis.previousResponseFetch;
    });
    const debugToggle = page.getByRole("checkbox", {
      name: "Debug",
      exact: true,
    });
    await debugToggle.check();
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.desktop.bootstrap()).settings.debug,
        ),
      )
      .toBe(true);
    await page.evaluate(
      (id) => window.desktop.careerSyncDate(id, "2026-10-24"),
      loggedJob.profile,
    );
    await expect(page.locator(".log-view")).toContainText("DATE SYNC COMPLETE");
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await window.desktop.bootstrap()).logs.some(
            (entry) =>
              entry.level === "debug" &&
              entry.message.includes("date-index cache"),
          ),
        ),
      )
      .toBe(true);
    await debugToggle.uncheck();
    await expect(page.locator(".log-view")).not.toContainText(
      "DATE SYNC START",
    );
    await app.evaluate(() => {
      globalThis.sheetFixture.transport.mutate("Beta", (tables) =>
        tables["Beta - Links - old"].push([
          1,
          "1/2/2026",
          "GLOBAL_SEARCH_ONLY Engineer",
          "Remote Match",
          "https://example.com/global-search-only",
          "Matched archive description",
          "Python",
        ]),
      );
    });
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Open profile Beta", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Google Sheet profile sections" })
      .getByRole("button", { name: "Links", exact: true })
      .click();
    const globalSearch = page.getByRole("checkbox", {
      name: "Search across all dates",
      exact: true,
    });
    await expect(globalSearch).not.toBeChecked();
    await expect(
      page.getByRole("button", { name: "All dates", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("textbox", { name: "Search Google Sheet jobs", exact: true })
      .fill("only GLOBAL_SEARCH");
    await globalSearch.check();
    await expect(page.getByLabel("Job date", { exact: true })).toBeDisabled();
    await expect(page.locator(".native-job-table")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Search Sheets", exact: true })
      .click();
    await expect(page.locator(".native-job-table")).toContainText(
      "GLOBAL_SEARCH_ONLY Engineer",
    );
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("checkbox", { name: "Select all filtered jobs", exact: true })
      .check();
    await expect(
      page.getByRole("button", { name: "Generate salaries", exact: true }),
    ).toBeEnabled();
    await page.screenshot({
      path: path.join(root, "cross-date-search.png"),
      fullPage: true,
    });
    expect(
      await app.evaluate(() =>
        Object.keys(globalThis.sheetFixture.tables.Beta).some((title) =>
          title.startsWith("_Workfolio_Search_"),
        ),
      ),
    ).toBe(false);
    await page
      .getByRole("button", { name: "Delete selected jobs (1)", exact: true })
      .click();
    await expect(page.locator(".native-job-table")).toHaveCount(0);
    await globalSearch.uncheck();
    await expect(page.getByLabel("Job date", { exact: true })).toBeEnabled();
    await app.evaluate(() => globalThis.sheetFixture.transport.mutate("Beta", tables => {tables["Beta - Info"].find(row => row[0] === "Ethnicity:")[1] = "";tables["Beta - Info"].find(row => row[0] === "Work Authorization")[1] = "";}));
    await page.getByRole("navigation", {name:"Google Sheet profile sections"}).getByRole("button", {name:"Profile",exact:true}).click();
    await page.getByRole("button", {name:"Identity",exact:true}).click();
    await page.getByLabel("Enable profile editing", {exact:true}).check();
    await expect(page.getByRole("button", {name:"Save profile",exact:true})).toBeEnabled();
    await page.getByRole("button", {name:"Save profile",exact:true}).click();
    await expect.poll(() => app.evaluate(() => globalThis.sheetFixture.tables.Beta["Beta - Info"].find(row => row[0] === "Ethnicity:")[1])).toBe("East Asian");
    await expect.poll(() => app.evaluate(() => globalThis.sheetFixture.tables.Beta["Beta - Info"].find(row => row[0] === "Work Authorization")[1])).toBe("US Citizen");
    await page.getByRole("navigation", {name:"Google Sheet profile sections"}).getByRole("button", {name:"Links",exact:true}).click();
    const invalidRemoval = page.getByRole("checkbox", {name: "Remove Not Valid jobs", exact: true});
    await expect(invalidRemoval).toBeChecked();
    await invalidRemoval.uncheck();
    await expect(invalidRemoval).not.toBeChecked();
    await invalidRemoval.check();
    for (const name of ["Aggressive mode", "Generate only empty / failed results"]) {
      const option = page.getByRole("checkbox", {name, exact: true});
      await expect(option).not.toBeChecked();
      await option.check();
      await expect(option).toBeChecked();
      await option.uncheck();
    }
    await page.getByRole("button", {name: "Batch workspace", exact: true}).click();
    await page.getByRole("checkbox", {name: "Aggressive mode", exact: true}).check();
    await page.getByRole("checkbox", {name: "Remove Not Valid jobs", exact: true}).uncheck();
    await page.getByRole("checkbox", {name: "Generate only empty / failed results", exact: true}).check();
    await page.getByRole("checkbox", {name: "Failed or missing results only", exact: true}).check();
    await page.getByRole("checkbox", {name: "Search across all dates", exact: true}).check();
    await expect.poll(() => page.evaluate(() => window.desktop.careerReadJobPreferences())).toEqual({aggressive:true, removeNotValid:false, onlyMissingOrFailed:true, onlyFailed:true, searchAcrossDates:true});
    await page.getByRole("button", {name: "Open profile Beta", exact: true}).click();
    await expect(page.getByRole("checkbox", {name: "Aggressive mode", exact: true})).not.toBeChecked();
    await expect(page.getByRole("checkbox", {name: "Remove Not Valid jobs", exact: true})).toBeChecked();
    await page.getByRole("button", {name: "Batch workspace", exact: true}).click();
    await expect(page.getByRole("checkbox", {name: "Aggressive mode", exact: true})).toBeChecked();
    await page.reload();
    await page.getByRole("navigation").getByRole("button", {name: "Profiles & applications", exact: true}).click();
    await expect(page.getByRole("checkbox", {name: "Aggressive mode", exact: true})).toBeChecked();
    await expect(page.getByRole("checkbox", {name: "Remove Not Valid jobs", exact: true})).not.toBeChecked();
    await expect(page.getByRole("checkbox", {name: "Generate only empty / failed results", exact: true})).toBeChecked();
    await expect(page.getByRole("checkbox", {name: "Failed or missing results only", exact: true})).toBeChecked();
    await expect(page.getByRole("checkbox", {name: "Search across all dates", exact: true})).toBeChecked();
    await page.getByRole("navigation").getByRole("button", {name: "Settings", exact: true}).click();
    await page.getByRole("navigation", {name: "Settings sections"}).getByRole("button", {name: "AI", exact: true}).click();
    const concurrency = page.getByRole("spinbutton", {name: "Concurrent career tasks", exact: true});
    const saveCareerAi = page.getByRole("button", {name: "Save career AI settings", exact: true});
    await expect(concurrency).toHaveValue("30");
    await concurrency.fill("60");
    await saveCareerAi.click();
    await expect.poll(() => page.evaluate(async () => (await window.desktop.careerSnapshot()).config.generationConcurrency)).toBe(60);
    for (const invalid of ["", "0", "-1", "2.5"]) {
      await concurrency.fill(invalid);
      await expect(saveCareerAi).toBeDisabled();
    }
    await concurrency.fill("30");
    await saveCareerAi.click();
    await expect.poll(() => page.evaluate(async () => (await window.desktop.careerSnapshot()).config.generationConcurrency)).toBe(30);
    await page.getByRole("navigation").getByRole("button", {name:"Profiles & applications",exact:true}).click();
    await page.getByRole("button", {name:"Open profile Beta",exact:true}).click();
    const identityBefore=await page.evaluate(async()=> (await window.desktop.careerSnapshot()).profiles.find(p=>p.sheetId==="Beta"));
    await page.getByRole("button", {name:"Edit connection",exact:true}).click();
    await page.getByLabel("Profile label",{exact:true}).fill("Beta bids");
    await page.getByRole("button", {name:"Link & read Google Sheet",exact:true}).click();
    await expect(page.locator(".native-profile-dialog")).toHaveCount(0);
    await expect(page.getByRole("button", {name:"Open profile Beta bids",exact:true})).toBeVisible();
    const identityAfter=await page.evaluate(async()=> (await window.desktop.careerSnapshot()).profiles.find(p=>p.sheetId==="Beta"));
    expect(identityAfter.name).toBe(identityBefore.name);
    expect(identityAfter.preferredName).toBe(identityBefore.preferredName);
    await app.evaluate(()=>globalThis.sheetFixture.transport.mutate("Beta",tables=>{
      tables["Beta - Info"].find(row=>row[0]==="Name:")[1]="Changed sheet full name";
      tables["Beta - Info"].push(["Preferred Name:","Candidate name"]);
    }));
    await page.getByRole("navigation", {name:"Google Sheet profile sections"}).getByRole("button", {name:"Profile",exact:true}).click();
    await page.getByRole("button",{name:"Refresh Info",exact:true}).click();
    await expect.poll(()=>page.evaluate(async()=>{
      const p=(await window.desktop.careerSnapshot()).profiles.find(p=>p.sheetId==="Beta");
      return {label:p.label,name:p.name,preferredName:p.preferredName};
    })).toEqual({label:"Beta bids",name:"Changed sheet full name",preferredName:"Candidate name"});
    await expect(page.getByRole("button", {name:"Open profile Beta bids",exact:true})).toBeVisible();
    const activityToggle=page.getByRole("button",{name:"Batch activity",exact:true});
    await expect(activityToggle).toHaveAttribute("aria-expanded","false");
    await expect(page.locator(".native-task")).toHaveCount(0);
    await activityToggle.click();
    await expect(activityToggle).toHaveAttribute("aria-expanded","true");
    await expect(page.locator(".native-task").first()).toBeVisible();
    await activityToggle.press("Enter");
    await expect(activityToggle).toHaveAttribute("aria-expanded","false");
    await page.getByRole("navigation", {name:"Google Sheet profile sections"}).getByRole("button", {name:"Links",exact:true}).click();
    const autoAfterCopy=page.getByRole("checkbox",{name:"Run complete workflow for this date after clipboard copying",exact:true});
    if(await autoAfterCopy.isChecked()) await autoAfterCopy.uncheck();
    for(const name of ["Search across all dates","Failed or missing results only"]) {
      const checkbox=page.getByRole("checkbox",{name,exact:true});
      if(await checkbox.isChecked()) await checkbox.uncheck();
    }
    await app.evaluate(async({clipboard})=>{await clipboard.writeText("https://example.com/late-formatting");});
    await page.getByRole("button",{name:"Copy clipboard for selected date",exact:true}).click();
    const lateRedRow=page.locator(".native-job-table tr").filter({has:page.locator('a[href="https://example.com/late-formatting"]')});
    await expect(lateRedRow).toBeVisible();
    await expect(lateRedRow).not.toHaveClass(/native-red-row/);
    await app.evaluate(()=>{
      const file=globalThis.sheetFixture.transport.files.Beta;
      const rows=file.tables["Beta - Links"];
      file.red["Beta - Links"].add(rows.findIndex(row=>row[4]==="https://example.com/late-formatting")+1);
    });
    await expect(lateRedRow).toHaveClass(/native-red-row/,{timeout:15000});
    await page.getByRole("button",{name:"Shared lists",exact:true}).click();
    await expect(page.getByRole("button",{name:"Import into Common blacklist companies",exact:true})).toBeDisabled();
    await page.getByLabel("Enable shared blacklist editing",{exact:true}).check();
    await page.getByLabel("TXT file for Common blacklist companies",{exact:true}).setInputFiles({name:"companies.txt",mimeType:"text/plain",buffer:Buffer.from("\ufeffTXT Company\r\nTXT COMPANY\r\nA C\r\nAC\r\n\r\n")});
    const txtCommonEntries=page.getByRole("list",{name:"Common blacklist companies entries",exact:true});
    await expect(txtCommonEntries.getByText("TXT Company",{exact:true})).toHaveCount(1);
    await expect(txtCommonEntries.getByText("A C",{exact:true})).toBeVisible();
    await expect(txtCommonEntries.getByText("AC",{exact:true})).toBeVisible();
    const exportPath=path.join(root,"exported-common-blacklist.txt");
    await app.evaluate(({session},filePath)=>{
      globalThis.blacklistExportState="waiting";
      session.defaultSession.once("will-download",(_event,item)=>{
        item.setSavePath(filePath);
        item.once("done",(_event,state)=>{globalThis.blacklistExportState=state;});
      });
    },exportPath);
    await page.getByRole("searchbox",{name:"Search Common blacklist companies",exact:true}).fill("TXT");
    await page.getByRole("button",{name:"Export Common blacklist companies",exact:true}).click();
    await expect.poll(()=>app.evaluate(()=>globalThis.blacklistExportState)).toBe("completed");
    const exportedCompanies=fs.readFileSync(exportPath,"utf8").replace(/^\ufeff/,"").trim().split(/\r?\n/);
    expect(exportedCompanies).toContain("TXT Company");
    expect(exportedCompanies).toContain("A C");
    expect(exportedCompanies).toContain("AC");
    expect(exportedCompanies.filter(name=>name.toLowerCase()==="txt company")).toHaveLength(1);
    await page.getByLabel("TXT file for Common temporary blacklist companies",{exact:true}).setInputFiles({name:"temporary.txt",mimeType:"text/plain",buffer:Buffer.concat([Buffer.from([255,254]),Buffer.from("TXT Temp\nTXT TEMP\n","utf16le")])});
    await expect(page.getByRole("list",{name:"Common temporary blacklist companies entries",exact:true}).getByText("TXT Temp",{exact:true})).toHaveCount(1);
    await page.getByRole("button",{name:"Save common blacklists to all profiles",exact:true}).click();
    await expect.poll(()=>app.evaluate(()=>globalThis.sheetFixture.tables.Alpha["Alpha - Blacklist"].slice(2).map(row=>row[0]).includes("TXT Company"))).toBe(true);
    await expect.poll(()=>app.evaluate(()=>globalThis.sheetFixture.tables.Beta["Beta - Blacklist"].slice(2).map(row=>row[1]).includes("TXT Temp"))).toBe(true);
    await page.getByRole("button",{name:"Open profile Beta bids",exact:true}).click();
    await page.getByRole("navigation",{name:"Google Sheet profile sections"}).getByRole("button",{name:"Blacklist & eligibility",exact:true}).click();
    await page.getByLabel("Enable blacklist editing",{exact:true}).check();
    const profileTxt=page.getByLabel("TXT file for Profile blacklist companies",{exact:true});
    await profileTxt.setInputFiles({name:"profile.txt",mimeType:"text/plain",buffer:Buffer.from("TXT Profile Co\nTXT PROFILE CO\n")});
    await expect(page.getByRole("list",{name:"Profile blacklist companies entries",exact:true}).getByText("TXT Profile Co",{exact:true})).toHaveCount(1);
    await page.getByRole("button",{name:"Save blacklist to Google Sheets",exact:true}).click();
    await expect.poll(()=>app.evaluate(()=>globalThis.sheetFixture.tables.Beta["Beta - Blacklist"].slice(2).map(row=>row[2]).includes("TXT Profile Co"))).toBe(true);
    expect(await app.evaluate(()=>globalThis.sheetFixture.tables.Alpha["Alpha - Blacklist"].slice(2).map(row=>row[2]).includes("TXT Profile Co"))).toBe(false);
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await page.getByLabel("Enable blacklist editing",{exact:true}).check();
    await profileTxt.setInputFiles({name:"too-long.txt",mimeType:"text/plain",buffer:Buffer.from("x".repeat(501))});
    await expect(page.getByRole("alert").filter({hasText:"Each company name must be 500 characters or fewer."})).toBeVisible();
    await page.getByRole("navigation",{name:"Google Sheet profile sections"}).getByRole("button",{name:"Profile",exact:true}).click();
    await expect(page.getByLabel("Profile status",{exact:true})).toHaveValue("Active");
    await page.getByLabel("Profile status",{exact:true}).selectOption("Paused");
    await expect(page.getByLabel("Profile status",{exact:true})).toHaveValue("Paused");
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect(page.getByLabel("Enable profile editing",{exact:true})).toBeDisabled();
    await expect(page.getByRole("button",{name:"Save profile",exact:true})).toBeDisabled();
    await expect(page.getByRole("button",{name:"Sync shared lists to this profile",exact:true})).toBeDisabled();
    await expect(page.getByRole("button",{name:"Edit connection",exact:true})).toBeDisabled();
    await expect(page.getByLabel("Profile status",{exact:true})).toBeEnabled();
    await page.screenshot({path:path.join(root,"paused-profile-header.png"),fullPage:true});
    expect(await page.evaluate(async()=>{
      const p=(await window.desktop.careerSnapshot()).profiles.find(p=>p.sheetId==="Beta");
      try{await window.desktop.careerSaveProfile({...p,name:"Forbidden edit",status:"Active"});return "unexpected success";}catch(error){return error.message;}
    })).toContain("read-only");
    await page.getByRole("navigation",{name:"Google Sheet profile sections"}).getByRole("button",{name:"Links",exact:true}).click();
    await expect(page.getByRole("button",{name:"Run complete workflow",exact:true})).toBeDisabled();
    await expect(page.getByRole("button",{name:"Generate salaries",exact:true})).toBeDisabled();
    await expect(page.getByRole("button",{name:"Copy clipboard for selected date",exact:true})).toBeDisabled();
    await page.getByRole("button",{name:"Batch workspace",exact:true}).click();
    await page.getByRole("checkbox",{name:"Select all profiles",exact:true}).check();
    await expect(page.getByRole("checkbox",{name:"Select profile Alpha",exact:true})).toBeChecked();
    await expect(page.getByRole("checkbox",{name:"Select profile Beta bids",exact:true})).not.toBeChecked();
    await expect(page.getByRole("checkbox",{name:"Select profile Beta bids",exact:true})).toBeDisabled();
    await expect.poll(()=>page.evaluate(async()=>(await window.desktop.careerSnapshot()).config.workspace.selectedProfiles.length)).toBe(1);
    await page.locator(".career-batch-profiles").screenshot({path:path.join(root,"active-batch-profile-selection.png")});
    await page.getByRole("button",{name:"Open profile Beta bids",exact:true}).click();
    await expect(page.getByLabel("Profile status",{exact:true})).toHaveValue("Paused");
    await page.getByLabel("Profile status",{exact:true}).selectOption("Active");
    await expect(page.getByLabel("Profile status",{exact:true})).toHaveValue("Active");
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Edit connection",exact:true})).toBeEnabled();
    await page.getByRole("button",{name:"Batch workspace",exact:true}).click();
    const scopeIds=await page.evaluate(async()=>{
      const profiles=(await window.desktop.careerSnapshot()).profiles;
      const alpha=profiles.find(p=>p.sheetId==="Alpha").id,beta=profiles.find(p=>p.sheetId==="Beta").id;
      await window.desktop.careerBatchImport([alpha],"https://example.com/scope-alpha","","2026-10-24");
      await window.desktop.careerBatchImport([beta],"https://example.com/scope-beta","","2026-10-24");
      await window.desktop.careerBatchImport([alpha],"https://example.com/scope-other-date","","2026-10-23");
      return {alpha,beta};
    });
    await page.getByRole("checkbox",{name:"Select all profiles",exact:true}).check();
    for(const name of ["Search across all dates","Failed or missing results only"]){const item=page.getByRole("checkbox",{name,exact:true});if(await item.isChecked())await item.uncheck();}
    await page.getByLabel("Batch date",{exact:true}).fill("2026-10-24");
    await page.getByRole("button",{name:"Refresh selected date",exact:true}).click();
    await page.getByRole("textbox",{name:"Search Google Sheet jobs",exact:true}).fill("scope-");
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-beta"]')).toBeVisible();
    expect(await page.locator(".career-profile-link-filter").evaluate(el => ({
      margin: getComputedStyle(el).marginTop, padding: getComputedStyle(el).paddingTop,
      height: el.getBoundingClientRect().height,
    }))).toMatchObject({margin:"0px",padding:"0px"});
    await app.evaluate(()=>{globalThis.captureBatchTargets=true;});
    await page.getByRole("button",{name:"Run complete workflow",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    const unfilteredWorkflow=await app.evaluate(()=>globalThis.lastBatchTargets);
    expect([...unfilteredWorkflow[1]].sort()).toEqual([scopeIds.alpha,scopeIds.beta].sort());
    const workflowLabels=page.locator(".native-jobs-actions > .native-check");
    const firstToggle=await workflowLabels.nth(0).boundingBox(),secondToggle=await workflowLabels.nth(1).boundingBox();
    expect(secondToggle.y-(firstToggle.y+firstToggle.height)).toBeGreaterThanOrEqual(10);
    await page.getByLabel("Filter links by profile",{exact:true}).click();
    await page.getByRole("checkbox",{name:"Show links for Beta bids",exact:true}).uncheck();
    await expect(page.getByRole("checkbox",{name:"Select profile Beta bids",exact:true})).toBeChecked();
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-alpha"]')).toBeVisible();
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-beta"]')).toHaveCount(0);
    await page.screenshot({path:path.join(root,"profile-link-multiselect.png"),fullPage:true});
    await page.getByRole("checkbox",{name:"All included profiles",exact:true}).check();
    await page.getByLabel("Filter links by profile",{exact:true}).click();
    await page.getByRole("button",{name:"Run complete workflow",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    expect(await app.evaluate(()=>globalThis.lastBatchTargets)).toEqual(unfilteredWorkflow);
    await page.getByRole("button",{name:"Select all filtered jobs",exact:true}).click();
    await page.getByRole("button",{name:"Run complete workflow",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    const checkedWorkflow=await app.evaluate(()=>globalThis.lastBatchTargets);
    expect([...checkedWorkflow[1]].sort()).toEqual([scopeIds.alpha,scopeIds.beta].sort());
    expect(checkedWorkflow[2].length).toBeGreaterThan(0);
    expect(checkedWorkflow[3].allForDate).toBe(false);
    await page.getByLabel("Filter links by profile",{exact:true}).click();
    await page.getByRole("checkbox",{name:"Show links for Beta bids",exact:true}).check();
    await page.getByLabel("Filter links by profile",{exact:true}).click();
    await page.getByRole("button",{name:"Run complete workflow",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    expect(await app.evaluate(()=>globalThis.lastBatchTargets)).toEqual(checkedWorkflow);
    await page.getByRole("button",{name:"Clear selection",exact:true}).click();
    await page.getByLabel("Filter links by profile",{exact:true}).click();
    await page.getByRole("checkbox",{name:"Show links for Beta bids",exact:true}).uncheck();
    await page.getByLabel("Filter links by profile",{exact:true}).click();
    await app.evaluate(()=>{globalThis.captureBatchTargets=false;});
    await page.locator(".native-jobs-actions").screenshot({path:path.join(root,"workflow-preference-spacing.png")});
    await page.getByRole("textbox",{name:"Search Google Sheet jobs",exact:true}).fill("alpha scope");
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-alpha"]')).toBeVisible();
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-beta"]')).toHaveCount(0);
    await page.getByRole("checkbox",{name:"Select profile Beta bids",exact:true}).uncheck();
    for(const name of ["Search across all dates","Failed or missing results only"]){const item=page.getByRole("checkbox",{name,exact:true});if(await item.isChecked())await item.uncheck();}
    await page.getByLabel("Batch date",{exact:true}).fill("2026-10-24");
    await page.getByRole("button",{name:"Refresh selected date",exact:true}).click();
    await page.getByRole("textbox",{name:"Search Google Sheet jobs",exact:true}).fill("scope-");
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-alpha"]')).toBeVisible();
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-beta"]')).toHaveCount(0);
    await expect(page.locator('.native-job-table a[href="https://example.com/scope-other-date"]')).toHaveCount(0);
    await expect.poll(()=>page.evaluate(async()=>(await window.desktop.careerSnapshot()).config.workspace.selectedProfiles)).toEqual([scopeIds.alpha]);
    await page.getByRole("button",{name:"Batch activity",exact:true}).click();
    await expect.poll(()=>page.evaluate(async()=>(await window.desktop.careerSnapshot()).config.workspace.activityExpanded)).toBe(true);
    await page.reload();
    await page.getByRole("navigation").getByRole("button",{name:"Profiles & applications",exact:true}).click();
    await expect(page.getByRole("checkbox",{name:"Select profile Alpha",exact:true})).toBeChecked();
    await expect(page.getByRole("checkbox",{name:"Select profile Beta bids",exact:true})).not.toBeChecked();
    await expect(page.getByRole("button",{name:"Batch activity",exact:true})).toHaveAttribute("aria-expanded","true");
    await page.getByRole("button",{name:"Batch activity",exact:true}).click();
    await expect.poll(()=>page.evaluate(async()=>(await window.desktop.careerSnapshot()).config.workspace.activityExpanded)).toBe(false);
    await page.screenshot({path:path.join(root,"compact-batch-workspace.png"),fullPage:true});
    await page.getByRole("button",{name:"Open profile Beta bids",exact:true}).click();
    const profileSections=page.getByRole("navigation",{name:"Google Sheet profile sections"});
    await profileSections.getByRole("button",{name:"Profile",exact:true}).click();
    await page.getByRole("button",{name:"Contact",exact:true}).click();
    await page.getByLabel("Enable profile editing",{exact:true}).check();
    await page.getByRole("textbox",{name:"First name",exact:true}).fill("BetaFirst");
    await page.getByRole("textbox",{name:"Middle name",exact:true}).fill("BetaMiddle");
    await page.getByRole("textbox",{name:"Last name",exact:true}).fill("BetaLast");
    const timezoneSelector=page.getByRole("combobox",{name:"Time zone",exact:true});
    await expect(timezoneSelector.getByRole("option",{name:"PT - Pacific Time",exact:true})).toHaveCount(1);
    await expect(timezoneSelector.getByRole("option",{name:"CT - Central Time",exact:true})).toHaveCount(1);
    await expect(timezoneSelector.getByRole("option",{name:"CET - Central European Time",exact:true})).toHaveCount(1);
    await timezoneSelector.selectOption("Europe/Berlin");
    await page.getByRole("button",{name:"Save profile",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    expect(await app.evaluate(()=>globalThis.sheetFixture.tables.Beta["Beta - Info"].some(r=>/^(first|middle|last) name:?$/i.test(r[0]||"")))).toBe(false);
    await page.getByRole("button",{name:"Field setup",exact:true}).click();
    await page.getByLabel("Enable profile editing",{exact:true}).check();
    await page.getByLabel("New profile field key",{exact:true}).fill("workAuthorization");
    await page.getByRole("button",{name:"Add profile field",exact:true}).click();
    await page.getByLabel("Find profile field definitions",{exact:true}).fill("workAuthorization");
    await page.getByLabel("Field label workAuthorization",{exact:true}).fill("EU work authorization");
    await page.getByLabel("Field type workAuthorization",{exact:true}).selectOption("checkbox");
    await page.getByRole("checkbox",{name:"Sync EU work authorization with Info sheet",exact:true}).check();
    await page.getByLabel("Sheet label workAuthorization",{exact:true}).fill("EU work rights");
    await page.getByRole("button",{name:"Move workAuthorization up",exact:true}).click();
    await page.getByLabel("Find profile field definitions",{exact:true}).fill("linkedin");
    await expect(page.getByRole("button",{name:"Remove field linkedin",exact:true})).toHaveCount(0);
    await expect(page.getByLabel("Field type linkedin",{exact:true})).toHaveCount(0);
    await page.getByRole("checkbox",{name:"Sync LinkedIn URL with Info sheet",exact:true}).uncheck();
    await page.getByLabel("Find profile field definitions",{exact:true}).fill("firstName");
    await page.getByRole("button",{name:"Move firstName up",exact:true}).click();
    await page.getByLabel("Find profile field definitions",{exact:true}).fill("");
    await page.locator(".career-field-setup").screenshot({path:path.join(root,"compact-profile-field-setup.png")});
    await page.getByRole("button",{name:"Contact",exact:true}).click();
    await expect(page.getByRole("textbox",{name:"LinkedIn URL",exact:true})).toBeVisible();
    await page.getByRole("checkbox",{name:"EU work authorization",exact:true}).check();
    await page.getByRole("button",{name:"Save profile",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    const customizedInfo=await app.evaluate(()=>globalThis.sheetFixture.tables.Beta["Beta - Info"]);
    expect(customizedInfo.some(r=>r[0]==="EU work rights"&&r[1]==="true")).toBe(true);
    expect(customizedInfo.some(r=>/linkedin/i.test(r[0]||""))).toBe(false);
    expect(customizedInfo.some(r=>r[0]==="Custom field:"&&r[1]==="Keep this value")).toBe(true);
    expect(customizedInfo.some(r=>r[0]==="Street Address")).toBe(true);
    expect(customizedInfo.find(r=>r[0]==="Time zone")?.[1]).toBe("CET");
    expect(customizedInfo.some(r=>/^(summary|experience|skills):?$/i.test(r[0]||""))).toBe(false);
    expect(customizedInfo.findIndex(r=>r[0]==="EU work rights")).toBeLessThan(customizedInfo.findIndex(r=>r[0]==="Current company"));
    await page.screenshot({path:path.join(root,"custom-profile-fields.png"),fullPage:true});
    await profileSections.getByRole("button",{name:"AI & templates",exact:true}).click();
    await expect(page.getByLabel("documents additional instructions",{exact:true})).not.toBeVisible();
    await page.getByText("Advanced settings",{exact:true}).click();
    const salaryRequest=page.getByRole("group",{name:"Salary request",exact:true});
    const documentsRequest=page.getByRole("group",{name:"Resume & cover letter request",exact:true});
    const documentInstructionsBefore=await page.getByLabel("documents additional instructions",{exact:true}).inputValue();
    await page.getByRole("checkbox",{name:"Documents input profile.email",exact:true}).check();
    await documentsRequest.getByRole("button",{name:"Reset inputs to defaults",exact:true}).click();
    await expect(page.getByRole("checkbox",{name:"Documents input profile.email",exact:true})).not.toBeChecked();
    await expect(page.getByRole("checkbox",{name:"Documents input profile.phone",exact:true})).not.toBeChecked();
    await expect(page.getByLabel("documents additional instructions",{exact:true})).toHaveValue(documentInstructionsBefore);
    await salaryRequest.getByRole("button",{name:"Clear selection",exact:true}).click();
    await page.getByRole("checkbox",{name:"Salary input job.title",exact:true}).check();
    await page.getByRole("checkbox",{name:"Salary input profile.firstName",exact:true}).check();
    await expect(page.getByRole("checkbox",{name:"Documents input profile.ssn",exact:true})).not.toBeChecked();
    await page.getByRole("button",{name:"Use international salary prompt",exact:true}).click();
    await page.getByLabel("salary user message layout",{exact:true}).fill("Role: {{job.title}}; Candidate: {{profile.firstName}}");
    await page.getByLabel("documents additional instructions",{exact:true}).fill("");
    await page.getByLabel("documents response instructions",{exact:true}).fill("");
    await page.getByLabel("salary response instructions",{exact:true}).fill("My salary response contract: {{request.responseJson}}");
    await documentsRequest.getByText("Complete request preview",{exact:true}).click();
    const documentPreview=await page.getByLabel("documents complete request preview",{exact:true}).inputValue();
    expect(documentPreview).not.toContain("missing structured profile fields alone");
    await salaryRequest.getByText("Complete request preview",{exact:true}).click();
    const salaryPreview=await page.getByLabel("salary complete request preview",{exact:true}).inputValue();
    expect(salaryPreview).toContain("My salary response contract:");
    expect(salaryPreview).not.toContain("{{request.responseJson}}");
    const sheetsCallsBefore=await app.evaluate(()=>globalThis.sheetFixture.calls.length);
    const saveGenerationSettings=page.getByRole("button",{name:"Save generation settings",exact:true});
    await saveGenerationSettings.click();
    await expect(saveGenerationSettings).toBeEnabled();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    const flexibleProfile=await page.evaluate(async()=>(await window.desktop.careerSnapshot()).profiles.find(p=>p.sheetId==="Beta"));
    expect(flexibleProfile.firstName).toBe("BetaFirst");
    expect(flexibleProfile.fieldDefinitions.findIndex(f=>f.key==="firstName")).toBeLessThan(flexibleProfile.fieldDefinitions.findIndex(f=>f.key==="name"));
    expect(flexibleProfile.extraFields.workAuthorization).toBe(true);
    expect(flexibleProfile.salaryCurrencies).toEqual([]);
    expect(flexibleProfile.aiRequests.documents.instructions).toBe("");
    expect(flexibleProfile.aiRequests.documents.responsePrompt).toBe("");
    expect(flexibleProfile.aiRequests.salary.responsePrompt).toBe("My salary response contract: {{request.responseJson}}");
    expect(flexibleProfile.aiRequests.salary.inputs).toEqual(["job.title","profile.firstName"]);
    expect(flexibleProfile.aiRequests.salary.userPrompt).toBe("Role: {{job.title}}; Candidate: {{profile.firstName}}");
    expect(await app.evaluate(()=>globalThis.sheetFixture.calls.length)).toBe(sheetsCallsBefore);
    await page.screenshot({path:path.join(root,"custom-ai-request.png"),fullPage:true});
    await profileSections.getByRole("button",{name:"Profile",exact:true}).click();
    await page.getByRole("button",{name:"Field setup",exact:true}).click();
    await page.getByLabel("Enable profile editing",{exact:true}).check();
    await page.getByRole("checkbox",{name:"Show Phone in profile",exact:true}).uncheck();
    await page.getByRole("button",{name:"Contact",exact:true}).click();
    await expect(page.getByRole("textbox",{name:"Phone",exact:true})).toHaveCount(0);
    await page.getByLabel("County",{exact:true}).fill("San Mateo County");
    await page.getByRole("button",{name:"Save profile",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    expect(await page.evaluate(async()=> (await window.desktop.careerSnapshot()).profiles.find(p=>p.sheetId==="Beta").fieldDefinitions.find(f=>f.key==="phone").hidden)).toBe(true);
    expect(await app.evaluate(()=>globalThis.sheetFixture.tables.Beta["Beta - Info"].find(row=>row[0]==="County")?.[1])).toBe("San Mateo County");
    await page.getByLabel("Enable profile editing",{exact:true}).check();
    await page.getByRole("button",{name:"Field setup",exact:true}).click();
    await page.getByRole("checkbox",{name:"Show Phone in profile",exact:true}).check();
    await page.getByRole("button",{name:"Contact",exact:true}).click();
    await expect(page.getByRole("textbox",{name:"Phone",exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Save profile",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await app.evaluate(({app,dialog})=>{
      const require=process.mainModule.require.bind(process.mainModule),fs=require('node:fs'),path=require('node:path');
      const source=path.join(app.getPath('userData'),'profile-download-test.html');
      globalThis.profileDownloadOriginal='<h1>Download original</h1><script>original source</script>';
      fs.writeFileSync(source,globalThis.profileDownloadOriginal);
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});
      dialog.showSaveDialog=async()=>({canceled:false,filePath:path.join(app.getPath('userData'),'profile-downloaded.html')});
    });
    await page.getByLabel("Enable profile editing",{exact:true}).check();
    await page.getByRole("button",{name:"Documents",exact:true}).click();
    await page.getByRole("button",{name:"Add HTML / PDF files",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await page.getByLabel("Enable profile editing",{exact:true}).uncheck();
    await expect(page.getByRole("button",{name:"Remove document",exact:true})).toBeDisabled();
    await expect(page.getByRole("button",{name:"Download",exact:true})).toBeEnabled();
    await page.getByRole("button",{name:"Download",exact:true}).click();
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    expect(await app.evaluate(({app})=>{
      const require=process.mainModule.require.bind(process.mainModule),fs=require('node:fs'),path=require('node:path');
      return fs.readFileSync(path.join(app.getPath('userData'),'profile-downloaded.html'),'utf8')===globalThis.profileDownloadOriginal;
    })).toBe(true);
    await page.screenshot({path:path.join(root,"profile-document-download.png"),fullPage:true});
    await profileSections.getByRole("button",{name:"Links",exact:true}).click();
    const protectionToggle=page.getByRole("checkbox",{name:"Protect Google Sheets during generation",exact:true});
    await protectionToggle.click();
    await expect.poll(()=>page.evaluate(async ids=>{
      const config=(await window.desktop.careerSnapshot()).config;
      return [config.generationProtectionByProfile?.[ids.alpha],config.generationProtectionByProfile?.[ids.beta]];
    },scopeIds)).toEqual([undefined,true]);
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    await expect(protectionToggle).toBeChecked();
    await page.screenshot({path:path.join(root,"google-sheet-protection.png"),fullPage:true});
    await protectionToggle.click();
    await expect.poll(()=>page.evaluate(async id=>(await window.desktop.careerSnapshot()).config.generationProtectionByProfile?.[id],scopeIds.beta)).toBe(false);
    await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    expect(errors).toEqual([]);
    console.log(
      "PASS: native Sheets IPC/UI with simulated Google transport: two profiles, direct append, common blacklist, stack checkboxes, Info cell edits, date-scoped red deletion, preserved layout. " +
        root,
    );
  } catch (error) {
    const page = await app.firstWindow();
    await page.screenshot({path:path.join(root,"failure.png"),fullPage:true}).catch(()=>{});
    fs.writeFileSync(path.join(root,"failure-ui.txt"),await page.locator("body").innerText().catch(()=>""));
    throw error;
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
