import "../../styles/settings.css";
import { WorkspaceNavigationSettings, type NavigationPage } from "./WorkspaceNavigationSettings";
import { NoteProviderSettings } from "./NoteProviderSettings";
import { CareerModelSettings } from "./CareerModelSettings";
import { NotePromptSettings } from "./NotePromptSettings";
import { RecordingFormatPicker } from "../recordings/RecordingFormatPicker";
import { RecordingNotePrompt } from "../recordings/RecordingNotePrompt";
import { NoteModelPicker } from "../notes/NoteModelPicker";
import { AudioInputPicker } from "../recordings/AudioInputPicker";
import { LiveModelConfig } from "../recordings/LiveModelConfig";
import { GoogleSettings } from "./GoogleSettings";
import { useState } from "react";
import {
  Download,
  KeyRound,
  Upload,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { atsModelSchema, defaults } from "../../../../shared/schema";
import type { DesktopState } from "../../hooks/useDesktop";
import { Card, Field, NumberField, Toggle } from "../../components/Controls";
import {
  DiarizationConfig,
  OutputConfig,
  TranscriptionConfig,
} from "../transcription/Configuration";
export function Settings({ state, pages, shortcuts, onShortcutsChange }: { state: DesktopState; pages: NavigationPage[]; shortcuts: string[]; onShortcutsChange: (values: string[]) => void }) {
  const [backupScope,setBackupScope]=useState<"all"|"career"|"calendar">("all");
  const [backupMedia,setBackupMedia]=useState(false);
  const [token, setToken] = useState("");
  const [tab, setTab] = useState("General");
  const [fileAction, setFileAction] = useState<"import" | "export" | "">("");
  const s = state.settings;
  const props = {
    settings: s,
    onChange: state.setSettings,
    system: state.system,
  };
  return (
    <div className="settings-content">
      <div className="button-row settings-actions">
        <span className="muted">{state.settingsStatus}</span>
        <button
          disabled={!!fileAction}
          onClick={() =>
            void state.run(async () => {
              setFileAction("import");
              try {
                const imported = await window.desktop.settingsFile("import");
                if (imported) state.setSettings(imported, false);
              } finally {
                setFileAction("");
              }
            })
          }
        >
          <Upload size={16} />
          Import
        </button>
        <button
          disabled={!!fileAction}
          onClick={() =>
            void state.run(async () => {
              setFileAction("export");
              try {
                await window.desktop.saveSettings(s);
                await window.desktop.settingsFile("export");
              } finally {
                setFileAction("");
              }
            })
          }
        >
          <Download size={16} />
          Export settings
        </button>
        <button
          onClick={() => {
            state.setSettings(
              structuredClone(defaults),
              "Settings reset to defaults. Your secure token is retained.",
            );
          }}
        >
          <RotateCcw size={16} />
          Reset defaults
        </button>
      </div>
      <nav className="settings-sections" aria-label="Settings sections">
        {[
          "General",
          "Recording",
          "Transcription",
          "AI",
          "Google",
          "Storage",
          "Advanced",
        ].map((name) => (
          <button
            key={name}
            className={tab === name ? "active" : ""} aria-current={tab === name ? "page" : undefined}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="settings-panel-stack" hidden={tab !== "Google"}>
        <GoogleSettings state={state} />
      </div>
      <div className="settings-panel-stack" hidden={tab !== "General"}>
        <WorkspaceNavigationSettings pages={pages} shortcuts={shortcuts} onChange={onShortcutsChange}/>
        <Card title="General">
          <div className="form-grid settings-general-fields">
            <Field label="When closing the window">
              <select
                value={s.closeBehavior}
                onChange={(e) =>
                  state.setSettings({
                    ...s,
                    closeBehavior: e.target.value as typeof s.closeBehavior,
                  })
                }
              >
                <option value="tray">Keep running in system tray</option>
                <option value="quit">Quit the application</option>
              </select>
            </Field>
            <Field label="Appearance">
              <select
                value={s.theme}
                onChange={(e) =>
                  state.setSettings({
                    ...s,
                    theme: e.target.value as typeof s.theme,
                  })
                }
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </Field>
            <Field label="Output directory">
              <div className="input-button">
                <input
                  readOnly
                  value={s.outputDirectory}
                  placeholder="Choose a folder"
                />
                <button
                  onClick={() =>
                    void state.run(async () => {
                      const directory = await window.desktop.selectDirectory();
                      if (directory)
                        state.setSettings((previous) => ({
                          ...previous,
                          outputDirectory: directory,
                        }));
                    })
                  }
                >
                  Browse
                </button>
              </div>
            </Field>
          </div>
        </Card>
      </div>
      {tab === "AI" && <div className="settings-panel-stack">
        <Card title="Default note model"><div className="settings-model-fields">
            <NoteModelPicker
              value={s.notesModel}
              onChange={(value) =>
                state.setSettings({
                  ...s,
                  notesModel: value as typeof s.notesModel,
                })
              }
            />
            <Field label="Meeting AI compute">
              <select
                value={s.notesDevice}
                onChange={(e) =>
                  state.setSettings({
                    ...s,
                    notesDevice: e.target.value as typeof s.notesDevice,
                  })
                }
              >
                <option value="auto">Auto</option>
                <option value="cpu">CPU</option>
                <option value="cuda">NVIDIA GPU</option>
              </select>
            </Field>
        </div></Card>
        <CareerModelSettings state={state}/>
        <Card title="ATS evaluation model" description="Applies to individual assessments and the complete workflow.">
          <Toggle label="Use a separate model for ATS" value={!!s.atsModel}
            onChange={enabled=>state.setSettings(previous=>({
              ...previous,
              atsModel:enabled?(atsModelSchema.safeParse(previous.notesModel).data??defaults.notesModel):"",
            }))}/>
          {s.atsModel&&<div className="settings-model-fields">
            <NoteModelPicker label="ATS evaluation" value={s.atsModel}
              onChange={atsModel=>state.setSettings(previous=>({...previous,atsModel}))}/>
          </div>}
        </Card>
        <NoteProviderSettings state={state}/>
        <NotePromptSettings state={state}/>
      </div>}
      <div className="settings-panel-stack" hidden={tab !== "Transcription"}>
        <Card
          title="Integrations · Hugging Face"
          description="Your token is encrypted with the operating system credential store. It is excluded from logs and settings exports."
        >
          <div className="token-field">
            <KeyRound size={20} />
            <input
              type="password"
              aria-label="Hugging Face token"
              autoComplete="off"
              spellCheck={false}
              value={token}
              placeholder={
                state.tokenConfigured
                  ? "Token securely saved · paste to replace"
                  : "Paste your Hugging Face token"
              }
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          <div className="button-row">
            <button
              className="primary"
              disabled={!token}
              onClick={() =>
                void state.run(async () => {
                  const result = await window.desktop.token("save", token);
                  setToken("");
                  state.setTokenConfigured(result.configured);
                  state.setNotice(result.message);
                })
              }
            >
              <Save size={16} />
              Save Token
            </button>
            <button
              disabled={!state.tokenConfigured}
              onClick={() =>
                void state.run(async () => {
                  const result = await window.desktop.token("remove");
                  state.setTokenConfigured(false);
                  state.setNotice(result.message);
                })
              }
            >
              <Trash2 size={16} />
              Remove Token
            </button>
            <button
              disabled={!state.tokenConfigured}
              onClick={() =>
                void state.run(async () => {
                  await window.desktop.saveSettings(s);
                  const result = await window.desktop.token("test");
                  state.setNotice(result.message);
                })
              }
            >
              Test Token / Model Access
            </button>
          </div>
        </Card>
      </div>
      <div className="settings-panel-stack" hidden={tab !== "Recording"}>
        <Card
          title="Recording & streaming"
          description="Free local caption models, with clear streaming and phrase-caption capabilities."
        >
          <div className="toggle-row">
            <Toggle
              label="Enable live captions for recordings"
              value={s.recordingLiveCaptions}
              onChange={(value) =>
                state.setSettings({ ...s, recordingLiveCaptions: value })
              }
            />
          </div>
          <div className="form-grid two-columns">
            <Field label="Recording folder">
              <div className="input-button">
                <input readOnly value={s.recordingDirectory} />
                <button
                  onClick={() =>
                    void state.run(async () => {
                      const folder = await window.desktop.selectDirectory();
                      if (folder)
                        state.setSettings({ ...s, recordingDirectory: folder });
                    })
                  }
                >
                  Browse
                </button>
              </div>
            </Field>
            <RecordingFormatPicker
              screen={true}
              label="Default video file format"
              value={s.recordingVideoFormat}
              onChange={(value) =>
                state.setSettings({
                  ...s,
                  recordingVideoFormat: value as typeof s.recordingVideoFormat,
                })
              }
            />
            <RecordingFormatPicker
              screen={false}
              label="Default audio file format"
              value={s.recordingAudioFormat}
              onChange={(value) =>
                state.setSettings({
                  ...s,
                  recordingAudioFormat: value as typeof s.recordingAudioFormat,
                })
              }
            />
            <AudioInputPicker
              label="Default microphone / audio input"
              value={s.recordMicrophoneDeviceId}
              onChange={(id) =>
                state.setSettings({ ...s, recordMicrophoneDeviceId: id })
              }
            />
            <LiveModelConfig settings={s} onChange={state.setSettings} />
            <Field label="Default recording note prompt">
              <select value={s.recordingNotePreset} onChange={event=>state.setSettings(previous=>({...previous,recordingNotePreset:event.target.value}))}>
                <option value="">Meeting minutes</option>{s.notePrompts.map(prompt=><option key={prompt.id} value={prompt.id}>{prompt.name}</option>)}
              </select>
            </Field>
            <RecordingNotePrompt
              value={s.recordingNotesPrompt}
              onChange={(value) =>
                state.setSettings({ ...s, recordingNotesPrompt: value })
              }
            />
            <Field label="Default transcript layout">
              <select
                value={s.transcriptView}
                onChange={(e) =>
                  state.setSettings({
                    ...s,
                    transcriptView: e.target.value as typeof s.transcriptView,
                  })
                }
              >
                <option value="flow">Flowing paragraphs</option>
                <option value="conversation">Conversation rows</option>
                <option value="cards">Segment cards</option>
              </select>
            </Field>
          </div>
          <div className="toggle-row">
            <Toggle
              label="Floating recording toolbar"
              value={s.floatingRecordingToolbar}
              onChange={(v) =>
                state.setSettings({ ...s, floatingRecordingToolbar: v })
              }
            />
            <Toggle
              label="Record screen by default"
              value={s.recordScreen}
              onChange={(v) => state.setSettings({ ...s, recordScreen: v })}
            />
            <Toggle
              label="Record microphone by default"
              value={s.recordMicrophone}
              onChange={(v) => state.setSettings({ ...s, recordMicrophone: v })}
            />
            <Toggle
              label="Record tab/window audio by default"
              value={s.recordSourceAudio}
              onChange={(v) =>
                state.setSettings({ ...s, recordSourceAudio: v })
              }
            />
            <Toggle
              label="AI meeting notes by default"
              value={s.autoNotes}
              onChange={(v) => state.setSettings({ ...s, autoNotes: v })}
            />
          </div>
          <p className="settings-help">
            The live captions switch applies to new recordings. Turning it off
            also skips automatic meeting notes; saved-file transcription remains
            available. System audio starts on for entire-screen and audio-only
            recording, and off for windows and tabs. Change it in recording
            setup when needed; system audio and source audio are mutually
            exclusive. Download streaming models in Models before selecting
            them. NVIDIA Nemotron Streaming 0.6B INT8 provides live captions.
            Auto prefers a compatible NVIDIA runtime and falls back to CPU.
            Phi-4 Mini runs meeting AI locally; Poe, OpenAI, OpenRouter and
            Claude use the API keys configured above. File transcription
            requires voice detection support and, when enabled, alignment
            support for the spoken language. Prepare these in Models before
            transcribing.
          </p>
        </Card>
      </div>
      <div className="settings-panel-stack" hidden={tab !== "Transcription"}>
        <TranscriptionConfig {...props} />
        <Card
          title="GPU / Performance"
          description="One heavy job at a time is recommended for GPUs with 8 GB VRAM."
        >
          <NumberField
            label="Concurrent heavy jobs"
            value={s.concurrency}
            onChange={(v) => state.setSettings({ ...s, concurrency: v! })}
            min={1}
            max={4}
          />
        </Card>
        <DiarizationConfig {...props} tokenConfigured={state.tokenConfigured} />
        <OutputConfig {...props} />
      </div>
      <div className="settings-panel-stack" hidden={tab !== "Recording"}>
        <Card
          title="Transcript playback"
          description="Start with a compact player; expand or use fullscreen when needed."
        >
          <Toggle
            label="Show floating captions in fullscreen"
            value={s.fullscreenCaptions}
            onChange={(value) =>
              state.setSettings({ ...s, fullscreenCaptions: value })
            }
          />
          <div className="form-grid two-columns">
            <Field label="Caption placement">
              <select
                value={s.captionPosition}
                onChange={(event) =>
                  state.setSettings({
                    ...s,
                    captionPosition: event.target
                      .value as typeof s.captionPosition,
                  })
                }
              >
                <option value="bottom">Bottom</option>
                <option value="top">Top</option>
              </select>
            </Field>
            <Field label="Caption text size">
              <select
                value={s.captionFontSize}
                onChange={(event) =>
                  state.setSettings({
                    ...s,
                    captionFontSize: Number(event.target.value),
                  })
                }
              >
                {[14, 16, 18, 20, 24, 28, 32].map((size) => (
                  <option value={size} key={size}>
                    {size} px
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <p className="settings-help">
            Captions stay above the fullscreen video and follow its playback
            position. Use Locate media in Transcript if the original file was
            moved or renamed. Choose the same recording; its transcript timings
            are retained.
          </p>
        </Card>
      </div>
      <div className="settings-panel-stack" hidden={tab !== "Storage"}>
        <Card
          title="Backup & restore"
          description="Back up your workspace, career data, or call calendar. Workspace backups include transcript history. Generated résumés and cover letters are saved as links, and recording history is excluded."
        >
          <p>
            Restore replaces workspace data after a preview and confirmation,
            and creates a safety backup first. Finish active work and save edits
            before continuing.
          </p>
          <div className="form-grid two-columns">
            <Field label="Backup contents"><select value={backupScope} onChange={event=>setBackupScope(event.target.value as typeof backupScope)}>
              <option value="all">Full workspace</option>
              <option value="career">Career profiles and call calendar</option>
              <option value="calendar">Call calendar only</option>
            </select></Field>
            {backupScope==="all"&&<Toggle label="Include transcript source media" hint="Copies the audio and video files used by your transcript history into the archive." value={backupMedia} onChange={setBackupMedia}/>}
          </div>
          <div className="button-row">
            <button
              disabled={!!state.backupProgress}
              onClick={() =>
                void state.run(async () => {
                  await window.desktop.saveSettings(s);
                  const result = await window.desktop.backupWorkspace({scope:backupScope,includeMedia:backupScope==="all"&&backupMedia});
                  if (result)
                    state.setNotice(
                      `Backup saved. ${result.missing ? result.missing + " unavailable files were skipped." : ""}`,
                    );
                })
              }
            >
              <Download size={16} />
              Back up workspace
            </button>
            <button
              disabled={!!state.backupProgress}
              onClick={() =>
                void state.run(() => window.desktop.restoreWorkspace())
              }
            >
              <Upload size={16} />
              Restore backup
            </button>
          </div>
        </Card>
        <Card
          title="Storage / Cache"
          description="The final transcript is always kept so it can be edited and re-exported."
        >
          <p className="path-text">{state.storagePath}</p>
          <button
            onClick={() =>
              void state.run(async () => {
                if (await window.desktop.clearCache())
                  state.setNotice(
                    "Transcript cache cleared. Exported files remain on disk.",
                  );
              })
            }
          >
            Clear transcript cache…
          </button>
        </Card>
      </div>
      <div className="settings-panel-stack" hidden={tab !== "Advanced"}>
        <Card
          title="Canary-Qwen runtime"
          description="Optional English-only offline model. Its separate NeMo environment keeps the built-in transcription runtime intact. Setup instructions: docs/speech-models.md."
        >
          <Field label="NeMo Python executable">
            <input
              value={s.canaryPythonPath}
              placeholder="C:\path\to\NeMo\python.exe"
              onChange={(e) =>
                state.setSettings((previous) => ({
                  ...previous,
                  canaryPythonPath: e.target.value,
                }))
              }
            />
          </Field>
          <button
            disabled={!s.canaryPythonPath}
            onClick={() =>
              void state.run(async () => {
                await window.desktop.saveSettings(s);
                const result = await window.desktop.system();
                const runtime = result.packages["Canary-Qwen runtime"];
                state.setNotice(
                  runtime?.working
                    ? "Canary-Qwen runtime is ready. Download its weights in Models before transcription."
                    : runtime?.error || "Runtime check failed.",
                );
              })
            }
          >
            Test Canary-Qwen runtime
          </button>
          <p className="settings-help">
            No official lightweight Canary-Qwen variant is available. Choose
            Nemotron INT8 in live caption settings for the lighter NVIDIA
            streaming option. Canary-Qwen keeps the full 2.5B model and uses
            BF16/FP16 on compatible GPUs.
          </p>
        </Card>
        <Card
          title="Advanced environment"
          description="Leave blank to use the bundled runtime (packaged app) or automatic discovery (development). Paths are applied when you leave the field; Python changes restart the backend."
        >
          <div className="form-grid">
            <Field label="Python executable (development)">
              <input
                key={s.pythonPath}
                placeholder="C:\path\to\python.exe"
                defaultValue={s.pythonPath}
                onBlur={(e) =>
                  state.setSettings((previous) => ({
                    ...previous,
                    pythonPath: e.target.value,
                  }))
                }
              />
            </Field>
            <Field
              label="Custom FFmpeg executable"
              hint="ffprobe must be in the same directory."
            >
              <input
                key={s.ffmpegPath}
                placeholder="C:\path\to\ffmpeg.exe"
                defaultValue={s.ffmpegPath}
                onBlur={(e) =>
                  state.setSettings((previous) => ({
                    ...previous,
                    ffmpegPath: e.target.value,
                  }))
                }
              />
            </Field>
          </div>
        </Card>
        <Card title="Diagnostics">
          <Toggle
            label="Log AI responses"
            hint="Log complete salary and resume/cover-letter replies, including successes and failures. Full data is also saved in ai-responses.jsonl in the log folder."
            value={s.logAiResponses}
            onChange={(value) =>
              state.setSettings({ ...s, logAiResponses: value })
            }
          />
          <Toggle
            label="Show debug logs"
            hint="Includes library details and technical errors. Tokens are redacted."
            value={s.debug}
            onChange={(v) => state.setSettings({ ...s, debug: v })}
          />
        </Card>
      </div>
    </div>
  );
}
