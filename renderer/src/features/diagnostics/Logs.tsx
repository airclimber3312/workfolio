import {useMemo,useState} from "react";
import {SearchInput} from "../../components/SearchInput";
import {useDebouncedValue} from "../../hooks/useDebouncedValue";
import {matchesSearch} from "../../../../shared/search";
import { Copy, Download, FolderOpen, Trash2 } from "lucide-react";
import type { DesktopState } from "../../hooks/useDesktop";
import { Card, Toggle } from "../../components/Controls";
export function Logs({ state }: { state: DesktopState }) {
  const [query,setQuery]=useState(""),[level,setLevel]=useState("all"),[limit,setLimit]=useState(200);
  const search=useDebouncedValue(query);
  const logs=useMemo(()=>state.logs.filter(entry=>(state.settings.debug||entry.level!=="debug")&&
    (level==="all"||entry.level===level)&&matchesSearch(search,[entry.message,entry.source||"",entry.jobId||""])).reverse(),[state.logs,state.settings.debug,level,search]);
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
      <div className="history-toolbar">
        <SearchInput aria-label="Search logs" placeholder="Search message, source, or job ID" value={query} onChange={event=>{setQuery(event.target.value);setLimit(200);}}/>
        <select aria-label="Filter log level" value={level} onChange={event=>{setLevel(event.target.value);setLimit(200);}}>
          <option value="all">All visible levels</option><option value="error">Errors</option><option value="normal">Information</option>{state.settings.debug&&<option value="debug">Debug</option>}
        </select>
        <small>{logs.length} matching entries</small>
      </div>
      <div className="log-view" role="log">
        {logs.length ? (
          logs.slice(0,limit).map((entry, index) => (
            <div className={`log-line ${entry.level}`} key={index}>
              <time>{new Date(entry.time).toLocaleString("en-US")}</time>
              <span>{entry.level.toUpperCase()}</span>
              <div>{(entry.source||entry.jobId)&&<small>{[entry.source,entry.jobId].filter(Boolean).join(" / ")}</small>}<pre>{entry.message}</pre></div>
            </div>
          ))
        ) : (
          <p className="muted">
            No matching log entries.
          </p>
        )}
      </div>
      {logs.length>limit&&<button onClick={()=>setLimit(value=>value+200)}>Show more entries</button>}
    </Card>
  );
}
