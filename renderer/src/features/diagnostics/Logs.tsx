import { Copy, Download, FolderOpen, Trash2 } from "lucide-react";
import type { DesktopState } from "../../hooks/useDesktop";
import { Card, Toggle } from "../../components/Controls";
export function Logs({ state }: { state: DesktopState }) {
  const logs = state.logs.filter(
    (entry) => state.settings.debug || entry.level === "normal",
  );
  return (
    <Card
      title="Logs & diagnostics"
      description="Local progress messages and technical details. Secrets are redacted."
      actions={
        <div className="toggle-row">
          <Toggle
            label="Log AI responses"
            value={state.settings.logAiResponses}
            onChange={(value) =>
              state.setSettings({ ...state.settings, logAiResponses: value })
            }
          />
          <Toggle
            label="Debug"
            value={state.settings.debug}
            onChange={(v) => state.setSettings({ ...state.settings, debug: v })}
          />
        </div>
      }
    >
      <div className="button-row">
        <button
          onClick={() => void state.run(() => window.desktop.logs("copy"))}
        >
          <Copy size={16} />
          Copy logs
        </button>
        <button
          onClick={() => void state.run(() => window.desktop.logs("save"))}
        >
          <Download size={16} />
          Save logs
        </button>
        <button
          onClick={() => void state.run(() => window.desktop.logs("folder"))}
        >
          <FolderOpen size={16} />
          Open folder
        </button>
        <button
          onClick={() =>
            void state.run(async () => {
              await window.desktop.logs("clear");
              state.setLogs([]);
            })
          }
        >
          <Trash2 size={16} />
          Clear
        </button>
      </div>
      <p className="settings-help">
        Complete AI response data is also saved in ai-responses.jsonl in the log
        folder when enabled.
      </p>
      <p className="settings-help">
        Debug shows Google Sheets sync ranges, cache hits and misses, request
        timings, response sizes, quota waits, retries and local processing
        stages. Enable it before syncing, then use Copy logs or Save logs.
      </p>
      <div className="log-view" role="log">
        {logs.length ? (
          logs.map((entry, index) => (
            <div className={`log-line ${entry.level}`} key={index}>
              <time>{new Date(entry.time).toLocaleTimeString("en-US")}</time>
              <span>{entry.level.toUpperCase()}</span>
              <pre>{entry.message}</pre>
            </div>
          ))
        ) : (
          <p className="muted">
            No logs yet. Processing and environment checks will appear here.
          </p>
        )}
      </div>
    </Card>
  );
}
