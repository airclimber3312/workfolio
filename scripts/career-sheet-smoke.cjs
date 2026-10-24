const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs"),
  path = require("node:path");
const { defaults } = require("../dist-electron/shared/schema.js");
const {
  profileToday,
  displayDate,
} = require("../dist-electron/shared/careerWorkbook.js");
(async () => {
  const root = path.resolve("test-results", "career-sheets-" + Date.now());
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, "settings.json"),
    JSON.stringify({ ...defaults, autoNotes: false }),
  );
  const env = { ...process.env, TRANSCRIBER_PROFILE: root };
  delete env.ELECTRON_RUN_AS_NODE;
  const exe = process.env.TRANSCRIBER_TEST_EXECUTABLE;
  const app = await electron.launch({
    ...(exe
      ? { executablePath: exe, args: ["--user-data-dir=" + root] }
      : { args: ["."] }),
    env,
  });
  try {
    const page = await app.firstWindow();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Create your first profile" })
      .click();
    await page
      .getByLabel("Full name", { exact: true })
      .fill("Example Candidate");
    await page.getByLabel("Preferred name", { exact: true }).fill("Example");
    for (let i = 1; i <= 4; i++) {
      await page.getByRole("button", { name: "Add company / role" }).click();
      await page
        .getByLabel("company " + i, { exact: true })
        .fill("Actual Company " + i);
      await page.getByLabel("role " + i, { exact: true }).fill("Engineer " + i);
      await page.getByLabel("dates " + i, { exact: true }).fill("2020–2024");
      await page
        .getByLabel("Achievements " + i, { exact: true })
        .fill("Built verified Python APIs " + i);
    }
    await page
      .getByRole("button", { name: "Add education", exact: true })
      .click();
    await page
      .getByLabel("Education school 1", { exact: true })
      .fill("Verified School");
    await page
      .getByLabel("Education degree 1", { exact: true })
      .fill("Bachelor of Science");
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .first()
      .click();
    await expect(
      page.locator(".toast-card").filter({ hasText: "Profile saved." }),
    ).toBeVisible();
    let snapshot = await page.evaluate(() => window.desktop.careerSnapshot()),
      p = snapshot.profiles[0];
    expect(p.employment).toHaveLength(4);
    expect(await page.locator(".career-profiles").count()).toBe(0);
    const template =
      process.env.CAREER_REFERENCE_TEMPLATE ||
      path.resolve("docs/templates/resume.html");
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, template);
    const imported = {
      resume: await page.evaluate(
        (id) => window.desktop.careerImportHtml(id, "resume"),
        p.id,
      ),
    };
    await app.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
      },
      process.env.CAREER_REFERENCE_TEMPLATE ||
        path.resolve("docs/templates/cover-letter.html"),
    );
    imported.cover = await page.evaluate(
      (id) => window.desktop.careerImportHtml(id, "cover"),
      p.id,
    );
    await page.evaluate(
      async ({ id, resume, cover }) => {
        const s = await window.desktop.careerSnapshot(id),
          p = s.profiles[0];
        await window.desktop.careerSaveProfile({
          ...p,
          defaultResumeTemplate: resume,
          defaultCoverTemplate: cover,
          includeWeekends: true,
          ssnLast4: "0059",
        });
        await window.desktop.careerConfig({
          model: "fixture-model",
          poeKey: "test-fixture-key-only",
          googleClientId: "",
        });
      },
      { id: p.id, resume: imported.resume.id, cover: imported.cover.id },
    );
    const file = path.join(root, "Applications.xlsx");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, file);
    await page.evaluate(
      (id) => window.desktop.careerWorkbook(id, "create"),
      p.id,
    );
    await page.reload();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Applications", exact: true })
      .click();
    const today = profileToday(p),
      row = (url, title) => [
        1,
        displayDate(today),
        title,
        "Hiring Co",
        url,
        "Build verified Python APIs",
        "Python",
        "",
        "Applied",
        "",
        "",
        "",
        "",
        "",
        "Pending",
      ],
      good = row("https://example.com/good", "API Engineer"),
      bad = row("https://example.com/bad", "Excluded Engineer"),
      text = [good, bad].map((r) => r.join("\t")).join("\n"),
      html =
        "<table>" +
        [good, bad]
          .map(
            (r, i) =>
              "<tr>" +
              r
                .map(
                  (v, c) =>
                    '<td style="' +
                    (i === 1 && c === 4
                      ? "text-decoration:line-through;"
                      : c === 6
                        ? "background:#ff0000;"
                        : "") +
                    '">' +
                    v +
                    "</td>",
                )
                .join("") +
              "</tr>",
          )
          .join("") +
        "</table>";
    await app.evaluate(
      async ({ clipboard, ClipboardItem }, { text, html }) => {
        await clipboard.write([
          new ClipboardItem({ "text/plain": text, "text/html": html }),
        ]);
      },
      { text, html },
    );
    await page.getByLabel("Application spreadsheet", { exact: true }).focus();
    await page.keyboard.press("Control+V");
    await expect(page.locator(".career-log-grid tbody tr")).toHaveCount(1);
    await expect(page.locator(".career-log-grid")).toContainText("Resume Link");
    snapshot = await page.evaluate(
      (id) => window.desktop.careerSnapshot(id),
      p.id,
    );
    expect(snapshot.applications).toHaveLength(1);
    const job = snapshot.applications[0];
    await page.evaluate(
      async ({ id, profileId }) => {
        const snapshot = await window.desktop.careerSnapshot(profileId),
          job = snapshot.applications.find((a) => a.id === id);
        await window.desktop.careerSaveApplication(
          { ...job, validity: "Valid" },
          true,
        );
      },
      { id: job.id, profileId: p.id },
    );
    await app.evaluate(() => {
      global.fetch = async (url, init) => {
        if (String(url) === "https://api.poe.com/v1/chat/completions") {
          const facts = JSON.parse(
            JSON.parse(init.body).messages.find((m) => m.role === "user")
              .content,
          ).profile;
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary: "Verified Python engineer.",
                      skills: ["Python"],
                      experience: facts.employment.map((e) => ({
                        experienceId: e.id,
                        company: e.company,
                        role: e.role,
                        dates: e.dates,
                        bullets: [e.details],
                      })),
                      education: ["Verified School"],
                      coverLetter:
                        "Dear hiring team,\n\nI build verified APIs.",
                      score: 85,
                      strengths: ["APIs"],
                      gaps: [],
                      salary: {
                        min: 140000,
                        max: 180000,
                        period: "Annual",
                        source: "AI estimate",
                        explanation: "Fixture estimate.",
                      },
                    }),
                  },
                },
              ],
            }),
          );
        }
        throw new Error("Unexpected network request in test.");
      };
    });
    await page
      .getByRole("checkbox", { name: "Select API Engineer", exact: true })
      .check();
    await page
      .getByRole("button", { name: "Tailor selected", exact: true })
      .click();
    await expect
      .poll(
        async () => {
          const s = await page.evaluate(() =>
            window.desktop.careerBatchSnapshot(),
          );
          return s.tasks.find((t) => t.action === "tailor")?.state;
        },
        { timeout: 30000 },
      )
      .toBe("Done");
    snapshot = await page.evaluate(
      (id) => window.desktop.careerSnapshot(id),
      p.id,
    );
    const saved = snapshot.applications[0],
      doc = snapshot.documents[0];
    expect(saved.processingStatus).toBe("DONE");
    expect(saved.resumeUrl).toMatch(/^file:/);
    expect(fs.readFileSync(doc.resumePath).subarray(0, 4).toString()).toBe(
      "%PDF",
    );
    expect(doc.result.experience).toHaveLength(4);
    expect(doc.resumeHtml).toContain("Actual Company 4");
    expect(doc.resumeHtml).not.toContain("Senior Software Engineer - Meta");
    expect(doc.coverHtml).not.toContain("Zhaoduo");
    expect(doc.coverHtml).toContain("Example");
    await page.getByRole("button", { name: "Copy today", exact: true }).click();
    expect(
      await app.evaluate(({ clipboard }) => clipboard.readText()),
    ).toContain(saved.resumeUrl);
    await page
      .getByRole("navigation", { name: "Profile sections" })
      .getByRole("button", { name: "Overview", exact: true })
      .click();
    await expect(page.locator(".career-payment-fee strong")).toHaveText(
      "$0.05",
    );
    await page
      .getByLabel("Payment frequency", { exact: true })
      .selectOption("2");
    await expect(page.locator(".career-payment-table tbody tr")).toHaveCount(
      14,
    );
    await page.screenshot({ path: path.join(root, "overview.png") });
    await page
      .getByRole("button", { name: "Applications", exact: true })
      .click();
    await page.screenshot({ path: path.join(root, "logs.png") });
    await page.evaluate(
      (id) => window.desktop.careerWorkbook(id, "push"),
      p.id,
    );
    const book = new (require("exceljs").Workbook)();
    await book.xlsx.readFile(file);
    expect(book.getWorksheet("Overview").getCell("B18").value.result).toBe(
      0.05,
    );
    expect(book.getWorksheet("Info").getCell("B14").value).toBe("0059");
    expect(
      book.definedNames.getRanges("GlobalBlacklist").ranges.length,
    ).toBeGreaterThan(0);
    const second = await page.evaluate(async (original) => {
      const snapshot = await window.desktop.careerSnapshot(original),
        p = snapshot.profiles.find((p) => p.id === original);
      await window.desktop.careerSaveProfile({
        ...p,
        generationModel: "model-A",
        salaryModel: "salary-A",
      });
      return await window.desktop.careerSaveProfile({
        ...p,
        id: crypto.randomUUID(),
        name: "Second Candidate",
        preferredName: "Second",
        generationModel: "model-B",
        salaryModel: "salary-B",
        workbookPath: "",
        templateWorkbookPath: "",
        workbookApproved: false,
        defaultResumeTemplate: "",
        defaultCoverTemplate: "",
      });
    }, p.id);
    await app.evaluate(() => {
      global.careerModelCalls = [];
      global.fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        global.careerModelCalls.push(body.model);
        const content = JSON.parse(
          body.messages.find((m) => m.role === "user").content,
        );
        if (!content.profile)
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      min: 130000,
                      max: 170000,
                      period: "Annual",
                      source: "AI estimate",
                      explanation: "Fixture estimate only.",
                    }),
                  },
                },
              ],
            }),
          );
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Verified career",
                    tech_stack: ["Python"],
                    ...Object.fromEntries(
                      content.profile.employment.map((e, i) => [
                        "company_experience_" + (i + 1),
                        [e.details],
                      ]),
                    ),
                    cover_letter:
                      "Dear team,\n\nActual evidence for this role.",
                  }),
                },
              },
            ],
          }),
        );
      };
    });
    await page.evaluate(
      async ({ ids, date }) => {
        const rows = [
          [
            1,
            date,
            "Batch role",
            "Batch Hiring",
            "https://example.com/batch",
            "Build verified APIs",
            "Python",
          ],
          [
            2,
            date,
            "Blocked role",
            "Blocked Hiring",
            "https://micro1.ai/job",
            "Build APIs",
            "Python",
          ],
        ]
          .map((r) => r.join("\t"))
          .join("\n");
        const result = await window.desktop.careerBatchImport(ids, rows);
        if (result.imported !== 4)
          throw new Error("Batch import count mismatch.");
      },
      { ids: [p.id, second.id], date: displayDate(today) },
    );
    await page.reload();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await expect(
      page.locator(".career-profile-chips input:checked"),
    ).toHaveCount(2);
    await expect(page.locator(".career-batch-grid tbody tr")).toHaveCount(5);
    await page
      .getByLabel("Search batch jobs", { exact: true })
      .fill("Batch role");
    await page
      .getByRole("button", { name: "Select all results", exact: true })
      .click();
    await page
      .getByRole("button", { name: "2. Generate salaries", exact: true })
      .click();
    await expect
      .poll(
        async () => {
          const s = await page.evaluate(() =>
            window.desktop.careerBatchSnapshot(),
          );
          return s.tasks.filter(
            (t) => t.action === "salary" && t.state === "Done",
          ).length;
        },
        { timeout: 15000 },
      )
      .toBe(2);
    expect((await app.evaluate(() => global.careerModelCalls)).sort()).toEqual([
      "salary-A",
      "salary-B",
    ]);
    await page.evaluate(
      async (ids) => {
        for (const id of ids) {
          const s = await window.desktop.careerSnapshot(id);
          for (const a of s.applications.filter(
            (a) => a.title === "Batch role",
          ))
            await window.desktop.careerSaveApplication(
              { ...a, validity: "Valid" },
              true,
            );
        }
      },
      { ids: [p.id, second.id] }.ids,
    );
    await page
      .getByRole("button", { name: "3. Tailor resume + cover", exact: true })
      .click();
    await expect
      .poll(
        async () => {
          const s = await page.evaluate(() =>
            window.desktop.careerBatchSnapshot(),
          );
          return s.tasks.filter(
            (t) => t.action === "tailor" && t.state === "Done",
          ).length;
        },
        { timeout: 30000 },
      )
      .toBe(2);
    expect((await app.evaluate(() => global.careerModelCalls)).sort()).toEqual([
      "model-A",
      "model-B",
      "salary-A",
      "salary-B",
    ]);
    for (const id of [p.id, second.id]) {
      const s = await page.evaluate(
          (id) => window.desktop.careerSnapshot(id),
          id,
        ),
        a = s.applications.find((a) => a.title === "Batch role");
      expect(a.salaryMin).toBe(130000);
      expect(s.documents[0].resumeHtml).toContain("project-block");
      expect(fs.existsSync(s.documents[0].resumePath)).toBe(true);
    }
    await page.getByLabel("Search batch jobs", { exact: true }).fill("");
    page.once("dialog", (d) => d.accept());
    await page
      .getByRole("button", { name: "Remove flagged", exact: true })
      .click();
    await expect(page.locator(".career-batch-grid tbody tr")).toHaveCount(3);
    await page.screenshot({ path: path.join(root, "batch.png") });
    await page
      .getByRole("button", { name: "Models & prompts", exact: true })
      .click();
    await expect(
      page.getByLabel("tailoring prompt", { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: path.join(root, "models-prompts.png") });
    const linkedin = path.join(root, "linkedin.html");
    fs.writeFileSync(
      linkedin,
      '<h1>Saved LinkedIn profile</h1><p>Readable without login</p><script>throw new Error("must not run")</script>',
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, linkedin);
    await page.evaluate(
      (id) => window.desktop.careerImportHtml(id, "linkedin"),
      p.id,
    );
    await page.reload();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    const opened = app.waitForEvent("window");
    await page
      .getByRole("button", { name: "View LinkedIn", exact: true })
      .click();
    const reader = await opened;
    await expect(
      reader.getByRole("heading", { name: "Saved LinkedIn profile" }),
    ).toBeVisible();
    await reader.close();
    console.log(
      "PASS: compact profile selector, four-company structured profile, actual template import, rich clipboard exclusion, editable sheet table, tailoring PDF links and salary, clipboard export, weekly/biweekly fees, named ranges, SSN last four, multi-profile paste/filter/removal, per-profile salary models and offline LinkedIn viewer. Evidence: " +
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
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
