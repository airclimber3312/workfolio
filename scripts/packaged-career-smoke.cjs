const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs"),
  path = require("node:path");
(async () => {
  const paths = require("./release-paths.cjs");
  const root = path.resolve(
    "test-results",
    "release-" + paths.version + "-" + Date.now(),
  );
  fs.mkdirSync(root, { recursive: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: path.join(paths.extractedRoot, "Workfolio.exe"),
    args: ["--user-data-dir=" + root],
    env,
    timeout: 120000,
  });
  app.process().stderr.on("data", (d) => process.stdout.write(d));
  app.process().stdout.on("data", (d) => process.stdout.write(d));
  try {
    const page = await app.firstWindow({ timeout: 120000 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.waitForLoadState("domcontentloaded");
    expect(await app.evaluate(({ app }) => app.getVersion())).toBe(
      paths.version,
    );
    const boot = await page.evaluate(() => window.desktop.bootstrap());
    expect(path.resolve(boot.storagePath).toLowerCase()).toBe(
      root.toLowerCase(),
    );
    const system = await page.evaluate(() => window.desktop.system());
    fs.writeFileSync(
      path.join(root, "system.json"),
      JSON.stringify(system, null, 2),
    );
    for (const [name, item] of Object.entries(system.packages))
      expect(item.working, name + " imports in bundled runtime").toBe(true);
    expect(system.ffmpeg.path.toLowerCase()).toContain("win-unpacked");
    expect(system.packages.torch.version).toContain("cu128");
    const snapshot = await page.evaluate(() => window.desktop.careerSnapshot());
    expect(snapshot.profiles).toEqual([]);
    // Exercise the actual worker-to-main OS encryption bridge inside app.asar.
    await page.evaluate(() =>
      window.desktop.careerConfig({
        model: "isolated-release-test-model",
        poeKey: "isolated-release-test-key",
      }),
    );
    expect(
      (await page.evaluate(() => window.desktop.careerSnapshot())).config
        .poeConfigured,
    ).toBe(true);
    const document = await app.evaluate(
      async ({ app, BrowserWindow }, root) => {
        const require = process.mainModule.require.bind(process.mainModule),
          path = require("node:path"),
          fs = require("node:fs");
        const { renderMarkdownValue } = require(
          path.join(
            app.getAppPath(),
            "dist-electron/electron/features/career/markdown.js",
          ),
        );
        const { secureHtml, printDocument } = require(
          path.join(
            app.getAppPath(),
            "dist-electron/electron/features/career/documents.js",
          ),
        );
        const html = secureHtml(
          "<html><body><h1>Release verification</h1>" +
            renderMarkdownValue(
              "**Bold**, *italic*, <u>underline</u>.\n\n- First item\n- Second item",
              true,
            ) +
            "</body></html>",
        );
        fs.writeFileSync(path.join(root, "markdown.html"), html);
        const bytes = await printDocument(html);
        fs.writeFileSync(path.join(root, "markdown.pdf"), bytes);
        return {
          pdf: Buffer.from(bytes).subarray(0, 4).toString(),
          formatted:
            html.includes("<strong>Bold</strong>") &&
            html.includes("<u>underline</u>"),
          windowCount: BrowserWindow.getAllWindows().length,
        };
      },
      root,
    );
    expect(document.pdf).toBe("%PDF");
    expect(document.formatted).toBe(true);
    expect(document.windowCount).toBe(1);
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "System", exact: true })
      .click();
    await page.screenshot({
      path: path.join(root, "packaged-system.png"),
      fullPage: true,
    });
    expect(errors).toEqual([]);
    console.log(
      "PASS packaged " +
        paths.version +
        ": isolated startup, all bundled AI runtime imports, FFmpeg, profile worker and formatted HTML/PDF output. GPU: " +
        JSON.stringify(system.cudaRuntimes) +
        ". Evidence: " +
        root,
    );
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
