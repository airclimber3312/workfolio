import type { WebContents } from "electron";

/** Renderer failures previously bypassed the backend IPC logger entirely. */
export function attachRendererDiagnostics(
  contents: WebContents,
  log: (message: string) => void,
) {
  contents.on("console-message", (details) => {
    if (details.level !== "error") return;
    const source = details.sourceId.startsWith("data:")
      ? "document"
      : details.sourceId;
    log(
      `[Renderer console] ${details.message.slice(0, 8000)}${source ? ` (${source}:${details.lineNumber})` : ""}`,
    );
  });
  contents.on("render-process-gone", (_event, details) => {
    log(`[Renderer process] ${details.reason}; exit code ${details.exitCode}`);
  });
  contents.on("did-fail-load", (_event, code, description) => {
    if (code !== -3) log(`[Renderer load] ${description} (${code})`);
  });
}
