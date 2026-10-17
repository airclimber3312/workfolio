const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs"),
  path = require("node:path");
const { defaults } = require("../dist-electron/shared/schema.js");
(async () => {
  const root = path.resolve("test-results", "career-" + Date.now());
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
    await expect(page.locator(".sidebar nav")).toBeVisible();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Create your first profile" })
      .click();
    await page.getByLabel("Full name", { exact: true }).fill("Alex Example");
    await page.getByLabel("Preferred name", { exact: true }).fill("Alex");
    await page
      .getByLabel("Email address", { exact: true })
      .fill("alex@example.com");
    await page
      .getByLabel(
        "Verified experience · employers, roles, dates and achievements",
        { exact: true },
      )
      .fill(
        "Actual Co · Engineer · 2020–2024\nBuilt reporting APIs in Python.",
      );
    await page
      .getByLabel("Skills · comma separated", { exact: true })
      .fill("Python, React");
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .first()
      .click();
    await expect(
      page.locator(".toast-card").filter({ hasText: "Profile saved." }),
    ).toBeVisible();
    let snapshot = await page.evaluate(() => window.desktop.careerSnapshot());
    const profile = snapshot.profiles[0];
    expect(profile.skills).toEqual(["Python", "React"]);
    expect(profile.sex).toBe("Male");
    expect(profile.ethnicity).toBe("Asian");
    await page
      .getByText("Private identity & passwords", { exact: true })
      .click();
    await page.getByRole("button", { name: "Unlock private fields" }).click();
    const ssn = page.getByLabel("SSN", { exact: true });
    await ssn.fill("TEST-PRIVATE-IDENTITY");
    await expect(ssn).toHaveAttribute("type", "password");
    expect(
      (
        await page
          .getByLabel("Application password", { exact: true })
          .inputValue()
      ).length,
    ).toBe(24);
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .first()
      .click();
    await expect
      .poll(async () =>
        page.evaluate(
          async (id) => (await window.desktop.careerPrivate(id)).ssn,
          profile.id,
        ),
      )
      .toBe("TEST-PRIVATE-IDENTITY");
    expect(
      JSON.stringify(
        await page.evaluate(() => window.desktop.careerSnapshot()),
      ),
    ).not.toContain("TEST-PRIVATE-IDENTITY");
    {
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(path.join(root, "workspace.sqlite"));
      expect(
        db
          .prepare("SELECT private_data FROM career_profiles WHERE id=?")
          .get(profile.id).private_data,
      ).not.toContain("TEST-PRIVATE-IDENTITY");
      db.close();
    }
    const linkedin = path.join(root, "linkedin.html");
    fs.writeFileSync(
      linkedin,
      "<h1>Alex Example</h1><p>Actual professional snapshot</p><script>window.BAD=true</script>",
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, linkedin);
    await page.evaluate(
      (id) => window.desktop.careerImportHtml(id, "linkedin"),
      profile.id,
    );
    const { jobId } = await page.evaluate(async (profileId) => {
      const jobId = crypto.randomUUID();
      for (let i = 0; i < 27; i++)
        await window.desktop.careerSaveApplication({
          id: i === 0 ? jobId : crypto.randomUUID(),
          profileId,
          date: "2026-10-17",
          title: i === 0 ? "API Engineer" : "Other job " + i,
          company: "Hiring Co",
          url: "https://example.com/jobs/" + i,
          description: "Build reporting APIs",
          stack: "Python",
          validity: "Valid",
          validityReason: "Manually reviewed.",
          createdAt: Date.now() + i,
          updatedAt: Date.now(),
          status: "Saved",
          comment: "",
          salaryMin: 140000,
          salaryMax: 180000,
          salaryPeriod: "Annual",
          resumeUrl: "",
          coverUrl: "",
        });
      return { jobId };
    }, profile.id);
    await page.reload();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "Profiles & applications", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Applications", exact: true })
      .click();
    await expect(page.locator(".career-job-row")).toHaveCount(25);
    await page.getByRole("button", { name: "Next application page" }).click();
    await expect(page.locator(".career-job-row")).toHaveCount(2);
    await page
      .getByRole("textbox", { name: "Search applications" })
      .fill("API Engineer");
    await expect(page.locator(".career-job-row")).toHaveCount(1);
    await page.locator(".career-job-row button").click();
    await expect(
      page.getByRole("textbox", { name: "Search applications" }),
    ).toHaveValue("API Engineer");
    await page.evaluate(() =>
      window.desktop.careerConfig({
        model: "test-fixture-model",
        googleClientId: "",
        poeKey: "isolated-test-key-only",
      }),
    );
    await app.evaluate(() => {
      global.__careerOriginalFetch = global.fetch;
      global.fetch = async (url, init) => {
        if (String(url) === "https://api.poe.com/v1/chat/completions") {
          global.__careerSent = JSON.parse(init.body);
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary:
                        "API engineer with confirmed reporting experience.",
                      skills: ["Python"],
                      experience: [
                        {
                          company: "Actual Co",
                          role: "Engineer",
                          dates: "2020–2024",
                          bullets: ["Built reporting APIs."],
                        },
                      ],
                      education: [],
                      coverLetter:
                        "Dear hiring team,\n\nI build reporting APIs.",
                      salary: {
                        min: 140000,
                        max: 180000,
                        period: "Annual",
                        source: "AI estimate",
                        explanation: "Fixture market estimate.",
                      },
                      score: 82,
                      strengths: ["Reporting API experience"],
                      gaps: ["No cloud experience supplied"],
                    }),
                  },
                },
              ],
            }),
          );
        }
        return global.__careerOriginalFetch(url, init);
      };
    });
    await page
      .getByRole("button", { name: "Generate documents & match score" })
      .click();
    await expect(
      page.getByText("Generated documents", { exact: false }),
    ).toBeVisible();
    await expect(page.locator(".career-score")).toHaveText("82/100");
    expect(
      await app.evaluate(() => JSON.stringify(global.__careerSent)),
    ).not.toContain("TEST-PRIVATE-IDENTITY");
    await expect(
      page
        .frameLocator('iframe[title="Generated document preview"]')
        .getByRole("heading", { name: "Summary", exact: true }),
    ).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.querySelector(".career-job-detail").scrollTop = 0;
    });
    await page.screenshot({ path: path.join(root, "applications.png") });
    const pdf = path.join(root, "resume.pdf");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, pdf);
    await page.getByRole("button", { name: "Export PDF", exact: true }).click();
    await expect.poll(() => fs.existsSync(pdf)).toBe(true);
    expect(fs.readFileSync(pdf).subarray(0, 4).toString()).toBe("%PDF");
    await page.getByRole("button", { name: "Profile", exact: true }).click();
    await page.getByText("LinkedIn · saved HTML", { exact: true }).click();
    await expect(
      page
        .frameLocator('iframe[title="LinkedIn profile snapshot"]')
        .getByRole("heading", { name: "Alex Example" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Connections", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: /Drive for desktop/ }),
    ).toBeVisible();
    const workbook = path.join(root, "Drive-Applications.xlsx");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, workbook);
    await page
      .getByRole("button", { name: "Create workbook", exact: true })
      .click();
    await expect.poll(() => fs.existsSync(workbook)).toBe(true);
    await expect(page.getByLabel("Workbook path", { exact: true })).toHaveValue(
      workbook,
    );
    await page
      .getByRole("button", { name: "Push to file", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Push to file", exact: true }),
    ).toBeEnabled();
    expect(
      (
        await page.evaluate(
          (id) => window.desktop.careerSnapshot(id),
          profile.id,
        )
      ).googleConnected,
    ).toBe(false);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(root, "file-connections.png") });
    await page
      .getByRole("button", { name: "Create profile", exact: true })
      .click();
    await page.getByLabel("Full name", { exact: true }).fill("Second Profile");
    await page
      .getByRole("button", { name: "Save profile", exact: true })
      .first()
      .click();
    await page
      .getByRole("button", { name: "Applications", exact: true })
      .click();
    await expect(page.locator(".career-job-row")).toHaveCount(0);
    snapshot = await page.evaluate(() => window.desktop.careerSnapshot());
    expect(snapshot.profiles.length).toBe(2);
    const docSnapshot = await page.evaluate(
      (id) => window.desktop.careerSnapshot(id),
      profile.id,
    );
    expect(docSnapshot.documents).toHaveLength(1);
    expect(docSnapshot.applications.find((a) => a.id === jobId).status).toBe(
      "Ready",
    );
    console.log(
      "PASS: profile CRUD, OS-encrypted private fields, password generation, persistent facts, isolated job lists, pagination/search retention, fixture Poe JSON generation, document score/history, local LinkedIn rendering real PDF export and XLSX creation/push through native pickers without Google authorization. Evidence: " +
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
