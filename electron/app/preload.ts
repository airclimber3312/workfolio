import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { DesktopAPI } from "../../shared/api";

const api: DesktopAPI = {
  careerInterviewProfiles: () => ipcRenderer.invoke("career:calls:profiles"),
  careerCallCalendar: () => ipcRenderer.invoke("career:calls:read"),
  careerSaveCalendarBlock: value => ipcRenderer.invoke("career:calls:block:save", value),
  careerDeleteCalendarBlock: id => ipcRenderer.invoke("career:calls:block:delete", id),
  careerSaveCall: (value, options) => ipcRenderer.invoke("career:calls:save", value, options),
  careerInterviewJobContext: (profile, application) => ipcRenderer.invoke("career:calls:job-context", profile, application),
  careerDeleteCall: id => ipcRenderer.invoke("career:calls:delete", id),
  careerDeleteCalls: ids => ipcRenderer.invoke("career:calls:delete-many", ids),
  careerDeleteCalendarProfile: id => ipcRenderer.invoke("career:calls:delete-profile", id),
  careerSaveCallReminderSettings: value => ipcRenderer.invoke("career:calls:reminder-settings", value),
  careerSaveCallOutcomeRules: value => ipcRenderer.invoke("career:calls:outcome-rules", value),
  careerSaveInterviewSettings: value => ipcRenderer.invoke("career:calls:settings", value),
  careerPreviewCallReminder: promptId => ipcRenderer.invoke("interview:reminder:preview", promptId),
  careerPreviewCallNotification: id => ipcRenderer.invoke("interview:reminder:preview-call", id),
  careerSaveCalendarColor: (id, color) => ipcRenderer.invoke("career:calls:color", id, color),
  careerSaveCalendarPreferences: value => ipcRenderer.invoke("career:calls:preferences", value),
  careerSaveWorkspacePreferences: (value) =>
    ipcRenderer.invoke("career:workspace:preferences:save", value),
  careerRefreshFormatting: (profile, copiedJobs) =>
    ipcRenderer.invoke("career:formatting:refresh", profile, copiedJobs),
  careerSyncSharedLists: (profile) =>
    ipcRenderer.invoke("career:shared-lists:sync", profile),
  careerOpenSheetTemplate: () =>
    ipcRenderer.invoke("career:sheet-template:open"),
  careerUrlCleanerRules: () => ipcRenderer.invoke("career:urls:rules"),
  careerSaveUrlCleanerRules: (rules) =>
    ipcRenderer.invoke("career:urls:rules:save", rules),
  careerCleanUrls: (profiles, applications) =>
    ipcRenderer.invoke("career:urls:clean", profiles, applications),
  careerReadJobPreferences: (profile) =>
    ipcRenderer.invoke("career:jobs:preferences", profile),
  careerSaveJobPreferences: (profile, value) =>
    ipcRenderer.invoke("career:jobs:preferences:save", profile, value),
  careerSaveDateSyncPreference: (enabled) =>
    ipcRenderer.invoke("career:date-sync:save", enabled),
  careerGeneratePassword: () => ipcRenderer.invoke("career:password"),
  careerReadClipboard: () => ipcRenderer.invoke("career:clipboard:read"),
  careerSnapshot: (id, options) =>
    ipcRenderer.invoke("career:snapshot", id, options),
  careerReadOverview: (id) => ipcRenderer.invoke("career:overview:read", id),
  careerSaveChoices: (choices) =>
    ipcRenderer.invoke("career:choices:save", choices),
  careerSyncDate: (id, date, options) =>
    ipcRenderer.invoke("career:date:sync", id, date, options),
  careerSyncGenerationStatus: (ids, date) =>
    ipcRenderer.invoke("career:generation-status:sync", ids, date),
  careerSearchJobs: (id, query, offset) =>
    ipcRenderer.invoke("career:jobs:search", id, query, offset),
  careerRefreshTab: (id, tab) =>
    ipcRenderer.invoke("career:tab:refresh", id, tab),
  careerReadPrivate: (id) => ipcRenderer.invoke("career:private", id),
  careerImportLinkedin: (id) =>
    ipcRenderer.invoke("career:linkedin:import", id),
  careerProfileDocuments: (id) =>
    ipcRenderer.invoke("career:profile-documents:list", id),
  careerImportProfileDocuments: (id) =>
    ipcRenderer.invoke("career:profile-documents:import", id),
  careerBidProofFolder: id => ipcRenderer.invoke("career:bid-proof:folder",id),
  careerBidProofSave: (id,template) => ipcRenderer.invoke("career:bid-proof:save",id,template),
  careerBidProofInventory: (id,date) => ipcRenderer.invoke("career:bid-proof:inventory",id,date),
  careerBidProofReport: (id,date,model,reference) => ipcRenderer.invoke("career:bid-proof:report",id,date,model,reference),
  careerGeneratedDocuments: (id, applications) => ipcRenderer.invoke("career:generated-documents",id,applications),
  careerGeneratedPreview: (id,document) => ipcRenderer.invoke("career:generated-preview",id,document),
  careerAtsAssessment: (id,document,evaluate) => ipcRenderer.invoke("career:ats",id,document,evaluate),
  careerReadProfileDocument: (id, document) =>
    ipcRenderer.invoke("career:profile-documents:read", id, document),
  careerDownloadProfileDocument: (id, document) =>
    ipcRenderer.invoke("career:profile-documents:download", id, document),
  careerRenameProfileDocument: (id, document, name) =>
    ipcRenderer.invoke("career:profile-documents:rename", id, document, name),
  careerRemoveProfileDocument: (id, document) =>
    ipcRenderer.invoke("career:profile-documents:remove", id, document),
  careerSaveProfileStatus: (profile, status) => ipcRenderer.invoke("career:profile:status", profile, status),
  careerNotifications: profile => ipcRenderer.invoke("career:notifications", profile),
  careerNotificationWebhook: (profile, provider) => ipcRenderer.invoke("career:notifications:webhook", profile, provider),
  careerSaveNotifications: (profile, rules, credentials) => ipcRenderer.invoke("career:notifications:save", profile, rules, credentials),
  careerTestNotification: (profile, provider, message) => ipcRenderer.invoke("career:notifications:test", profile, provider, message),
  careerSaveProfileGenerationSettings: (profile, settings) => ipcRenderer.invoke("career:profile:generation-settings", profile, settings),
  careerSaveProfile: (profile, privateData) =>
    ipcRenderer.invoke("career:profile:save", profile, privateData),
  careerDeleteProfile: (id) => ipcRenderer.invoke("career:profile:delete", id),
  careerConfig: (value) => ipcRenderer.invoke("career:config", value),
  careerSaveGenerationLock: (enabled, profileIds) => ipcRenderer.invoke("career:generation-lock:save", enabled, profileIds),
  careerTestPoe: () => ipcRenderer.invoke("career:poe:test"),
  careerAssignServiceAccount: (profile,email) => ipcRenderer.invoke("career:serviceAccount:assign",profile,email),
  careerServiceAccount: (action, email) =>
    ipcRenderer.invoke("career:serviceAccount", action, email),
  careerSheet: (id, action) => ipcRenderer.invoke("career:sheet", id, action),
  careerRefreshSheets: (ids, fresh) =>
    ipcRenderer.invoke("career:sheets:refresh", ids, fresh),
  careerWriteCommonBlacklist: (ids, companies, temporary) =>
    ipcRenderer.invoke("career:blacklist:common", ids, companies, temporary),
  careerReadInfo: (id) => ipcRenderer.invoke("career:info:read", id),
  careerWriteInfo: (id, rows, expected) =>
    ipcRenderer.invoke("career:info:write", id, rows, expected),
  careerReadBlacklist: (id) => ipcRenderer.invoke("career:blacklist:read", id),
  careerWriteBlacklist: (id, rows, expected) =>
    ipcRenderer.invoke("career:blacklist:write", id, rows, expected),
  careerRemoveRed: (ids, apps) =>
    ipcRenderer.invoke("career:sheet:removeRed", ids, apps),
  careerBatchSnapshot: (includeApplications, scope) =>
    ipcRenderer.invoke("career:batch:snapshot", includeApplications, scope),
  careerBatchImport: (ids, text, html, date) =>
    ipcRenderer.invoke("career:batch:import", ids, text, html, date),
  careerBatchStart: (action, ids, apps, scope) =>
    ipcRenderer.invoke("career:batch:start", action, ids, apps, scope),
  careerSortByStack: (ids, date, direction) =>
    ipcRenderer.invoke("career:links:sortStack", ids, date, direction),
  careerRemoveNotValid: (ids, selected) =>
    ipcRenderer.invoke("career:sheet:removeNotValid", ids, selected),
  careerSaveCopyWorkflowPreference: (profile, enabled) =>
    ipcRenderer.invoke("career:copy-workflow:save", profile, enabled),
  careerBatchCancel: () => ipcRenderer.invoke("career:batch:cancel"),
  careerBatchRemove: (ids, apps, flagged) =>
    ipcRenderer.invoke("career:batch:remove", ids, apps, flagged),
  careerReadApplication: (id, application) =>
    ipcRenderer.invoke("career:application:read", id, application),
  careerSaveApplication: (value, choice, expected) =>
    ipcRenderer.invoke("career:application:save", value, choice, expected),
  careerCopyRows: (id, options) =>
    ipcRenderer.invoke("career:rows:copy", id, options),
  careerImportHtml: (id, kind, dropped) => ipcRenderer.invoke("career:html", id, kind, dropped),
  careerDeleteTemplate: (id, template) =>
    ipcRenderer.invoke("career:template:delete", id, template),
  careerChooseOutputFolder: () => ipcRenderer.invoke("career:folder:choose"),
  careerClearGenerated: (profiles, apps, kind) =>
    ipcRenderer.invoke("career:generated:clear", profiles, apps, kind),
  careerOpenUrl: (url) => ipcRenderer.invoke("career:url", url),
  renameJob: (id, name) => ipcRenderer.invoke("job:rename", id, name),
  recordingToolbar: (rows) => ipcRenderer.invoke("recording:toolbar", rows),
  relinkTranscript: (id) => ipcRenderer.invoke("transcript:relink", id),
  transcriptPlayback: (value) =>
    ipcRenderer.invoke("transcript:playback", value),
  mediaAvailability: (kind, id, audioPath) =>
    ipcRenderer.invoke("media:availability", kind, id, audioPath),
  backupWorkspace: (options) => ipcRenderer.invoke("workspace:backup", options),
  restoreWorkspace: () => ipcRenderer.invoke("workspace:restore"),
  captureSources: () => ipcRenderer.invoke("capture:sources"),
  openBrowserCapture: (kind, audio) =>
    ipcRenderer.invoke("capture:browser:open", kind, audio),
  requestBrowserCapture: (source, id) =>
    ipcRenderer.invoke("capture:browser:request", source, id),
  answerBrowserCapture: (id, sdp) =>
    ipcRenderer.invoke("capture:browser:answer", id, sdp),
  releaseBrowserCapture: (id) =>
    ipcRenderer.invoke("capture:browser:release", id),
  prepareCapture: (id, audio) =>
    ipcRenderer.invoke("capture:prepare", id, audio),
  prepareSystemAudio: () => ipcRenderer.invoke("capture:systemAudio"),
  openSoundSettings: () => ipcRenderer.invoke("capture:soundSettings"),
  beginRecording: (options) => ipcRenderer.invoke("recording:begin", options),
  appendRecording: (id, bytes) =>
    ipcRenderer.invoke("recording:append", id, bytes),
  liveTranscribe: (id, samples) =>
    ipcRenderer.invoke("recording:live", id, samples),
  haltLive: (id, reason) => ipcRenderer.invoke("recording:halt", id, reason),
  setRecordingPaused: (id, paused) =>
    ipcRenderer.invoke("recording:paused", id, paused),
  finishRecording: (id) => ipcRenderer.invoke("recording:finish", id),
  recordings: () => ipcRenderer.invoke("recordings"),
  openRecording: (id) => ipcRenderer.invoke("recording:open", id),
  openRecordingFolder: (id) => ipcRenderer.invoke("recording:folder", id),
  transcribeRecording: (id, saveNote, notePreset) => ipcRenderer.invoke("recording:transcribe", id, saveNote, notePreset),
  setRecordingTags: (id, tags) =>
    ipcRenderer.invoke("recording:tags", id, tags),
  renameRecording: (id, name) =>
    ipcRenderer.invoke("recording:rename", id, name),
  deleteRecording: (id) => ipcRenderer.invoke("recording:delete", id),
  deleteRecordings: (ids, options) =>
    ipcRenderer.invoke("recordings:delete", ids, options),
  exportLiveTranscript: (id, format) =>
    ipcRenderer.invoke("recording:export", id, format),
  createTranscriptNote: (id) => ipcRenderer.invoke("note:transcript", id),
  notes: () => ipcRenderer.invoke("notes"),
  saveNote: (note, inheritSourceTags) => ipcRenderer.invoke("note:save", note, inheritSourceTags),
  deleteNote: (id) => ipcRenderer.invoke("note:delete", id),
  deleteNotes: (ids) => ipcRenderer.invoke("notes:delete", ids),
  deleteAllNotes: () => ipcRenderer.invoke("notes:deleteAll"),
  attachNoteAssets: (id) => ipcRenderer.invoke("note:attach", id),
  openNoteAsset: (id) => ipcRenderer.invoke("note:asset:open", id),
  noteSources: () => ipcRenderer.invoke("notes:sources"),
  noteModelStatus: (model) => ipcRenderer.invoke("notes:modelStatus", model),
  prepareNoteModel: (model) => ipcRenderer.invoke("notes:modelPrepare", model),
  noteProviders: () => ipcRenderer.invoke("notes:providers"),
  saveNoteProvider: (value) => ipcRenderer.invoke("notes:providerSave", value),
  noteProviderBalance: (provider) => ipcRenderer.invoke("notes:providerBalance", provider),
  noteProviderModels: (provider) =>
    ipcRenderer.invoke("notes:providerModels", provider),
  assistNote: (input) => ipcRenderer.invoke("note:assist", input),
  bootstrap: () => ipcRenderer.invoke("bootstrap"),
  selectFiles: () => ipcRenderer.invoke("files:select"),
  extractTranscriptAudio: (id, format) => ipcRenderer.invoke("transcript:extractAudio", id, format),
  extractAudio: (file, format) => ipcRenderer.invoke("files:extractAudio", file, format),
  addFiles: (paths) => ipcRenderer.invoke("files:add", paths),
  droppedPath: (file) => webUtils.getPathForFile(file),
  selectDirectory: () => ipcRenderer.invoke("directory:select"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  settingsFile: (action) => ipcRenderer.invoke("settings:file", action),
  token: (action, value) => ipcRenderer.invoke("token", action, value),
  system: () => ipcRenderer.invoke("system"),
  modelLibrary: () => ipcRenderer.invoke("models:library"),
  removeLibraryModel: (id) => ipcRenderer.invoke("models:remove", id),
  downloadModel: (id) => ipcRenderer.invoke("models:download", id),
  models: () => ipcRenderer.invoke("models"),
  deleteModel: (name) => ipcRenderer.invoke("models:delete", name),
  clearCache: () => ipcRenderer.invoke("cache:clear"),
  enqueue: (paths, settings, speakerOverrides) =>
    ipcRenderer.invoke("jobs:enqueue", paths, settings, speakerOverrides),
  exportTranscripts: (ids, settings) => ipcRenderer.invoke("jobs:export", ids, settings),
  jobAction: (id, action, settings) =>
    ipcRenderer.invoke("jobs:action", id, action, settings),
  deleteJob: (id, options) => ipcRenderer.invoke("jobs:delete", id, options),
  deleteJobs: (ids, options) =>
    ipcRenderer.invoke("jobs:deleteMany", ids, options),
  setJobTags: (id, tags) => ipcRenderer.invoke("jobs:tags", id, tags),
  clearCompleted: (options, ids) =>
    ipcRenderer.invoke("jobs:clear", options, ids),
  transcript: (id) => ipcRenderer.invoke("transcript:get", id),
  saveTranscript: (id, transcript) =>
    ipcRenderer.invoke("transcript:save", id, transcript),
  openPath: (path, action) => ipcRenderer.invoke("path:open", path, action),
  logs: (action) => ipcRenderer.invoke("logs", action),
  onUpdate: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      data: Parameters<typeof callback>[0],
    ) => callback(data);
    ipcRenderer.on("update", listener);
    return () => ipcRenderer.removeListener("update", listener);
  },
};
contextBridge.exposeInMainWorld("desktop", api);
