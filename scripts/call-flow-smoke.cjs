// Verify call editor transitions against the real Electron calendar and database.
const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs"), path = require("node:path");
const { defaults } = require("../dist-electron/shared/schema.js");

(async () => {
  const root = path.resolve("test-results", "call-flow-" + Date.now());
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ ...defaults, closeBehavior: "quit" }));
  const env = { ...process.env, WORKFOLIO_PROFILE: root };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ["."], env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByRole("navigation").getByRole("button", { name: "Interviews", exact: true }).click();
    await page.getByRole("button", { name: "New interview", exact: true }).click();
    const newCall = page.getByRole("dialog", { name: "Schedule interview" });
    await newCall.getByLabel("Interview profile", { exact: true }).fill("Test candidate");
    await newCall.getByLabel("Company", { exact: true }).fill("Flow fixture");
    await newCall.getByRole("button", { name: /Save (interview|past call)/ }).click();
    const flow = page.getByRole("dialog", { name: "Interview flow" });
    await expect(flow).toContainText("Flow fixture");
    const details = page.getByRole("dialog", { name: "Interview details" });
    const selectedStep = flow.locator(".interview-flow-node.is-selected");
    await selectedStep.click();
    await details.getByLabel("Job title", { exact: true }).fill("Edited role");
    await details.getByRole("button", { name: /Save (interview|past call)/ }).click();
    await expect(flow).toContainText("Edited role");
    await selectedStep.click();
    await details.getByLabel("Job title", { exact: true }).fill("Discarded change");
    await details.getByRole("button", { name: "Close dialog" }).click();
    await expect(flow).toContainText("Edited role");
    await selectedStep.click();
    await page.keyboard.press("Escape");
    await expect(flow).toBeVisible();
    await flow.getByRole("button", { name: "Close dialog" }).click();
    console.log("PASS: saving and closing call details opens the selected interview flow.");
  } finally {
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
