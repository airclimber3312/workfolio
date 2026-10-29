import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { expect, it, vi } from "vitest";
import { attachRendererDiagnostics } from "../../electron/app/rendererDiagnostics";

it("records renderer exceptions, process crashes and load failures in diagnostics", () => {
  const contents = new EventEmitter(),
    log = vi.fn();
  attachRendererDiagnostics(contents as unknown as WebContents, log);
  contents.emit("console-message", {
    level: "error",
    message: "RangeError: Invalid time zone",
    sourceId: "app.js",
    lineNumber: 42,
  });
  contents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 3 });
  contents.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND");
  expect(log.mock.calls.map(([message]) => message)).toEqual([
    "[Renderer console] RangeError: Invalid time zone (app.js:42)",
    "[Renderer process] crashed; exit code 3",
    "[Renderer load] ERR_FILE_NOT_FOUND (-6)",
  ]);
  contents.emit("console-message", { level: "info", message: "routine" });
  contents.emit("did-fail-load", {}, -3, "ERR_ABORTED");
  expect(log).toHaveBeenCalledTimes(3);
});

it("does not write an inline document's full data URL to diagnostics", () => {
  const contents = new EventEmitter(),
    log = vi.fn();
  attachRendererDiagnostics(contents as unknown as WebContents, log);
  contents.emit("console-message", {
    level: "error",
    message: "Display failed",
    sourceId: "data:text/html,private document",
    lineNumber: 1,
  });
  expect(log).toHaveBeenCalledWith(
    "[Renderer console] Display failed (document:1)",
  );
});
