const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs"), path = require("node:path");
const { defaults } = require("../dist-electron/shared/schema.js");

(async () => {
  const root = path.resolve("test-results", "career-rendering-" + Date.now());
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ ...defaults, autoNotes: false }));
  const bootstrap = path.join(root, "fixture.cjs");
  fs.writeFileSync(bootstrap, `
    const {app}=require('electron'); app.setAppPath(${JSON.stringify(process.cwd())});
    const {randomUUID}=require('node:crypto');
    const {WorkspaceDatabase}=require(${JSON.stringify(path.resolve("dist-electron/electron/infrastructure/database.js"))});
    const {CareerRepository}=require(${JSON.stringify(path.resolve("dist-electron/electron/features/career/repository.js"))});
    const {profileSchema}=require(${JSON.stringify(path.resolve("dist-electron/shared/career.js"))});
    const db=new WorkspaceDatabase(${JSON.stringify(root)}),repo=new CareerRepository(db);
    for(let i=0;i<10;i++){
      const label=i===9?'Armon Safai':'Profile '+(i+1);
      const p=repo.saveProfile(profileSchema.parse({id:randomUUID(),label,name:label,createdAt:i+1,updatedAt:i+1}));
      if(i===9)db.connection.prepare("UPDATE career_profiles SET data=json_set(data,'$.timezone',?) WHERE id=?").run('Pacific Timezone',p.id);
    }
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?)").run('date-sync:on-change','false');
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?)").run('apply-status-catalog-v2','true');
    db.connection.close();
    require(${JSON.stringify(path.resolve("dist-electron/electron/app/main.js"))});
  `);
  const env = { ...process.env, TRANSCRIBER_PROFILE: root };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [bootstrap], env, timeout: 60000 });
  try {
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "Profiles & applications", exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Workspace views" }).getByRole("button", { name: /^Open profile / })).toHaveCount(10);
    for (const label of ["Profile 1", "Armon Safai", "Profile 5", "Armon Safai", "Profile 9", "Armon Safai"]) {
      await page.getByRole("button", { name: "Open profile " + label, exact: true }).click();
      await expect(page.getByRole("navigation", { name: "Google Sheet profile sections" })).toBeVisible();
      await expect(page.locator(".career-sheet-loading")).toHaveCount(0);
    }
    const timezone = await page.evaluate(async () => (await window.desktop.careerSnapshot()).profiles.find(p => p.label === "Armon Safai").timezone);
    expect(timezone).toBe("America/Los_Angeles");
    await expect(page.getByText("Some profile data needs attention", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Review profile", exact: true })).toBeVisible();
    await page.getByRole("navigation", { name: "Google Sheet profile sections" }).getByRole("button", { name: "AI & templates", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Resume & cover letter generation", exact: true })).toBeVisible();
    await page.screenshot({ path: path.join(root, "armon-loaded.png"), fullPage: true });

    // A caught child-render exception must preserve profile navigation and reach Logs.
    await page.evaluate(() => {
      window.fixtureFailDate = true;
      const original = Intl.DateTimeFormat;
      Intl.DateTimeFormat = new Proxy(original, {
        construct(target, args) {
          if (window.fixtureFailDate && args[0] === "en-US" && args[1]?.month === "long")
            throw new Error("Fixture profile rendering failure");
          return Reflect.construct(target, args);
        },
      });
    });
    // Normal snapshot polling triggers a re-render; no interaction with a failed panel is required.
    await expect(page.getByRole("heading", { name: "Could not display Armon Safai / ai", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open profile Profile 1", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Google Sheet profile sections" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Review profile", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh Info from Sheets", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(async () => (await window.desktop.bootstrap()).logs.some(entry => entry.message.includes("[Renderer console]") && entry.message.includes("Fixture profile rendering failure")))).toBe(true);
    await page.screenshot({ path: path.join(root, "recoverable-error.png"), fullPage: true });
    await page.evaluate(() => { window.fixtureFailDate = false; });
    await page.getByRole("button", { name: "Open profile Profile 1", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Resume & cover letter generation", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Could not display/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Open profile Armon Safai", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Resume & cover letter generation", exact: true })).toBeVisible();

    // Browser event-handler exceptions are outside React boundaries, but must still be logged.
    await page.evaluate(() => { setTimeout(() => { throw new Error("Fixture uncaught renderer failure"); }, 0); });
    await expect.poll(() => page.evaluate(async () => (await window.desktop.bootstrap()).logs.some(entry => entry.message.includes("Fixture uncaught renderer failure")))).toBe(true);
    console.log("PASS: ten-profile switching, legacy timezone, recoverable rendering errors, navigation recovery and renderer logs. " + root);
  } catch (error) {
    const page = await app.firstWindow();
    await page.screenshot({ path: path.join(root, "failure.png"), fullPage: true }).catch(() => {});
    fs.writeFileSync(path.join(root, "failure-ui.txt"), await page.locator("body").innerText().catch(() => ""));
    throw error;
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(w => w.destroy())).catch(() => {});
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
