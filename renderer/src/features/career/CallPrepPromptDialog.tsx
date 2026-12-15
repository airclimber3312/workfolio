import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { CallReminderPayload } from "../../../../shared/careerCallReminders";
import { CallDialog } from "./CallDialog";

export function CallPrepPromptDialog({ callId, onClose }: { callId: string; onClose: () => void }) {
  const [payload, setPayload] = useState<CallReminderPayload>();
  const [promptId, setPromptId] = useState("");
  const [error, setError] = useState("");
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const value = await window.desktop.careerCallPrepPrompt(callId);
        if (active) {
          setPayload(value);
          setPromptId(value.promptId);
        }
      } catch (error) {
        if (active) setError((error as Error).message);
      }
    }
    void load();
    return () => { active = false; };
  }, [callId]);

  const prompt = payload?.prompts.find(item => item.id === promptId);
  async function copyPrompt() {
    if (!prompt) return;
    setCopying(true);
    setError("");
    try {
      await window.desktop.copyText(prompt.text);
      setCopied(true);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setCopying(false);
    }
  }

  return <CallDialog title="Call prep prompt" subtitle={payload && [payload.call.company, payload.call.title, payload.call.stage].filter(Boolean).join(" · ")} wide onClose={onClose}>
    <div className="call-dialog-body">
      {payload && <>
        <label>Prompt template<select aria-label="Prompt template" value={promptId} disabled={copying} onChange={event => {
          setPromptId(event.target.value);
          setCopied(false);
          setError("");
        }}>{payload.prompts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Preparation prompt<textarea aria-label="Preparation prompt" className="call-prompt-template" rows={10} readOnly value={prompt?.text || ""}/></label>
      </>}
      {!payload && !error && <p role="status">Loading preparation prompt…</p>}
      {error && <p role="alert" className="call-error">{error}</p>}
    </div>
    <footer className="call-dialog-actions">
      <button type="button" onClick={onClose}>Close</button>
      <button type="button" className="primary" disabled={!prompt?.text || copying} onClick={() => void copyPrompt()}>
        {copied ? <Check size={14}/> : <Copy size={14}/>}
        <span aria-live="polite">{copied ? "Copied" : "Copy prompt"}</span>
      </button>
    </footer>
  </CallDialog>;
}
