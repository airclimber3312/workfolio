// Verify call editor and history flows against the real Electron calendar and database.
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
    const details = page.getByRole("dialog", { name: "Interview details" });
    const calendarCall = page.locator(".call-timed-event").filter({ hasText: "Flow fixture" });
    await expect(newCall).toBeHidden();
    await expect(flow).toBeHidden();
    await calendarCall.click();
    await details.getByRole("button", { name: "Close dialog" }).click();
    await expect(flow).toBeHidden();
    await calendarCall.click();
    await details.getByRole("button", { name: /Save (interview|past call)/ }).click();
    await expect(details).toBeHidden();
    await expect(flow).toBeHidden();
    await calendarCall.click();
    await details.getByRole("button", { name: "View flow" }).click();
    await expect(flow).toContainText("Flow fixture");
    const selectedStep = flow.locator(".interview-flow-node.is-selected");
    await selectedStep.click();
    await details.getByLabel("Job title", { exact: true }).fill("Edited role");
    await details.getByRole("button", { name: /Save (interview|past call)/ }).click();
    await expect(flow).toContainText("Edited role");
    await selectedStep.click();
    await details.getByLabel("Job title", { exact: true }).fill("Discarded change");
    const previewOpened = app.waitForEvent("window");
    await details.getByRole("button", { name: "Preview reminder" }).click();
    const prep = await previewOpened;
    await expect(prep.locator("#company")).toHaveText("Flow fixture");
    await expect(prep.locator("#role")).toContainText("Edited role");
    await expect(prep.locator("#prompt")).toHaveValue(/You are my interview assistant/);
    await expect(prep.locator("#preview")).toBeVisible();
    await prep.locator("#dismiss").click();
    await expect(details.getByLabel("Job title", { exact: true })).toHaveValue("Discarded change");
    await details.getByRole("button", { name: "Close dialog" }).click();
    await expect(flow).toContainText("Edited role");
    await selectedStep.click();
    await page.keyboard.press("Escape");
    await expect(flow).toBeVisible();
    await flow.getByRole("button", { name: "Close dialog" }).click();
    console.log("PASS: saving or closing call details returns to the view that opened them.");

    const slot = page.getByRole("button", { name: /^Schedule interview .* 10:30 / }).first();
    await slot.click();
    const time = await newCall.getByLabel("Date & time").inputValue();
    expect(time).toMatch(/T10:30$/);
    await newCall.getByLabel("Duration (min)", { exact: true }).fill("45");
    await newCall.getByLabel("Company", { exact: true }).fill("Interview draft");
    await newCall.getByRole("checkbox", { name: "Block time" }).check();
    const block = page.getByRole("dialog", { name: "Block calendar time" });
    await expect(block.getByLabel("Starts at")).toHaveValue(time);
    await expect(block.getByLabel("Duration (min)", { exact: true })).toHaveValue("45");
    await expect(block.getByLabel("Company", { exact: true })).toHaveCount(0);
    await block.getByRole("checkbox", { name: "Block time" }).uncheck();
    await expect(newCall.getByLabel("Company", { exact: true })).toHaveValue("Interview draft");
    await newCall.getByRole("checkbox", { name: "Block time" }).check();
    await block.getByLabel("Title", { exact: true }).fill("Focus time");
    await block.getByRole("button", { name: "Save block", exact: true }).click();
    await expect(page.getByRole("button", { name: "Blocked: Focus time", exact: true })).toBeVisible();
    const calendar = await page.evaluate(() => window.desktop.careerCallCalendar());
    expect(calendar.calls).toHaveLength(1);
    expect(calendar.blocks).toHaveLength(1);
    expect(calendar.blocks[0]).toMatchObject({ title: "Focus time", duration: 45, profileId: calendar.calls[0].profileId });
    console.log("PASS: a calendar slot can be saved as a block, and switching back restores the interview draft.");

    await page.evaluate(async original => {
      const day = 24 * 60 * 60 * 1000;
      const fallback = { id: crypto.randomUUID(), name: "Default prep", template: "Prepare for {{company}}" };
      const technical = { id: crypto.randomUUID(), name: "Technical prep", template: "{{interviewStage}} at {{company}}\n{{notes}}" };
      await window.desktop.careerSaveCallReminderSettings({
        enabled: false, minutesBefore: 10, promptTemplate: fallback.template, prompts: [fallback, technical], defaultPromptId: fallback.id,
      });
      await window.desktop.careerSaveCall({
        ...original, startsAt: new Date(Date.now() - 3 * day).toISOString(), outcome: "Passed", notes: "Initial screening notes",
      });
      await window.desktop.careerSaveCall({
        ...original, id: crypto.randomUUID(), previousCallId: original.id, stage: "Technical",
        startsAt: new Date(Date.now() + 7 * day).toISOString(), outcome: "Scheduled", notes: "Upcoming technical notes", promptId: technical.id,
      });
      await window.desktop.careerSaveCall({ ...original, id: crypto.randomUUID(), company: "Other company" });
      window.dispatchEvent(new Event("workfolio:calls-changed"));
    }, calendar.calls[0]);
    await page.getByRole("button", { name: "Call history", exact: true }).click();
    const history = page.locator(".call-history");
    const group = history.locator(".call-history-group").filter({ hasText: "Flow fixture" });
    const otherGroup = history.locator(".call-history-group").filter({ hasText: "Other company" });
    const search = page.getByRole("searchbox", { name: "Search interviews" });
    const latest = page.getByRole("checkbox", { name: "Match latest step only" });
    await expect(otherGroup).toBeVisible();
    await search.fill("initial screening");
    await expect(otherGroup).toHaveCount(0);
    await expect(group.locator("summary")).toContainText("2 steps");
    await latest.check();
    await expect(group).toHaveCount(0);
    await search.fill("upcoming technical");
    await expect(group).toBeVisible();
    await page.getByLabel("Filter interview type").selectOption("Intro");
    await expect(group).toHaveCount(0);
    await page.getByLabel("Filter interview type").selectOption("Technical");
    await page.getByRole("button", { name: "Upcoming", exact: true }).click();
    await group.locator("summary").click();
    await expect(group.getByText("Initial screening notes")).toBeVisible();
    await expect(group.getByText("Upcoming technical notes")).toBeVisible();
    await expect(history.getByText("Select all (2)", { exact: true })).toBeVisible();
    await history.getByRole("checkbox", { name: "Select all filtered calls" }).check();
    const showPrep = history.getByRole("button", { name: "Preview reminder" });
    await expect(showPrep).toHaveCount(0);
    await group.getByRole("checkbox", { name: /^Select call Flow fixture Intro/ }).uncheck();
    await showPrep.click();
    const promptText = prep.locator("#prompt");
    await expect(promptText).toHaveValue("Technical at Flow fixture\nUpcoming technical notes");
    await prep.locator("#prompt-choice").selectOption({ label: "Default prep" });
    await expect(promptText).toHaveValue("Prepare for Flow fixture");
    await prep.getByRole("button", { name: "Copy prompt" }).click();
    await expect(prep.getByRole("button", { name: /Copied/ })).toBeVisible();
    expect((await page.evaluate(() => window.desktop.careerReadClipboard())).text).toBe("Prepare for Flow fixture");
    await prep.locator("#dismiss").click();
    await showPrep.click();
    await expect(promptText).toHaveValue("Technical at Flow fixture\nUpcoming technical notes");
    const scheduledOpened = app.waitForEvent("window");
    await page.evaluate(async original => {
      const state = await window.desktop.careerCallCalendar();
      await window.desktop.careerSaveCallReminderSettings({ ...state.reminders, enabled: true });
      await window.desktop.careerSaveCall({
        ...original, id: crypto.randomUUID(), company: "Scheduled notification fixture",
        startsAt: new Date(Date.now() + 20 * 60000).toISOString(), outcome: "Scheduled", reminderMinutes: 30,
      });
    }, calendar.calls[0]);
    const scheduled = await scheduledOpened;
    await expect(scheduled.locator("#company")).toHaveText("Scheduled notification fixture");
    await expect(scheduled.locator("#preview")).toBeHidden();
    await expect(prep.locator("#company")).toHaveText("Flow fixture");
    await scheduled.locator("#dismiss").click();
    await prep.locator("#dismiss").click();
    console.log("PASS: the selected call previews its reminder window, and a due alert opens independently.");
    await page.getByRole("button", { name: "Past", exact: true }).click();
    await expect(group).toHaveCount(0);
    console.log("PASS: Call History can match the latest step and still display all steps of a matching interview.");

    await page.evaluate(async () => {
      const { calls } = await window.desktop.careerCallCalendar();
      const technical = calls.find(call => call.company === "Flow fixture" && call.stage === "Technical");
      const intro = calls.find(call => call.id === technical.previousCallId);
      await window.desktop.careerSaveCall({ ...technical, startsAt: new Date(Date.parse(intro.startsAt) - 86400000).toISOString() });
      window.dispatchEvent(new Event("workfolio:calls-changed"));
    });
    await latest.uncheck();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await group.locator("summary").click();
    await group.getByRole("button", { name: "View interview flow for Flow fixture Technical" }).click();
    await expect(flow.locator(".interview-flow-node strong")).toHaveText(["Technical", "Intro"]);
    await expect(flow.locator(".interview-flow-node").first()).toContainText("Linked from step 2");
    console.log("PASS: rescheduled interviews appear in date order in the flow, with their links intact.");
  } finally {
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
