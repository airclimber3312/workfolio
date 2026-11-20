import type { Job, LogEntry, MediaFile, ModelInfo, Settings, SystemInfo, Transcript } from './schema';
import type { WorkspaceAPI } from './workspace';
import type {CareerAPI} from './career';
export interface DesktopAPI extends WorkspaceAPI,CareerAPI {
  renameJob(id:string,name:string):Promise<void>;
  recordingToolbar(rows:{id:string;name:string;paused:boolean;busy:boolean}[]):Promise<void>;
  bootstrap(): Promise<{settings: Settings; jobs: Job[]; logs: LogEntry[]; tokenConfigured: boolean; storagePath: string}>;
  selectFiles(): Promise<MediaFile[]>;
  extractAudio(path: string, format: 'mp3' | 'm4a' | 'wav' | 'flac'): Promise<MediaFile | null>;
  addFiles(paths: string[]): Promise<MediaFile[]>;
  droppedPath(file: File): string;
  selectDirectory(): Promise<string | null>;
  saveSettings(settings: Settings): Promise<Settings>;
  copyText(text: string): Promise<void>;
  settingsFile(action: 'import' | 'export'): Promise<Settings | null>;
  token(action: 'save' | 'remove' | 'test', value?: string): Promise<{configured: boolean; message: string}>;
  system(): Promise<SystemInfo>;
  modelLibrary(): Promise<import('./modelLibrary').LibraryModel[]>;
  removeLibraryModel(id:string): Promise<import('./modelLibrary').LibraryModel[]|null>;
  downloadModel(id:string): Promise<import('./modelLibrary').LibraryModel[]>;
  models(): Promise<ModelInfo[]>;
  deleteModel(name: string): Promise<boolean>;
  clearCache(): Promise<boolean>;
  enqueue(paths: string[], settings: Settings, speakerOverrides?: Record<string, number | null>): Promise<Job[]>;
  exportTranscripts(ids: string[], settings: Settings): Promise<void>;
  jobAction(id: string, action: 'cancel' | 'retry' | 'retryDiarization' | 'export' | 'remove', settings?: Settings): Promise<void>;
  deleteJob(id:string,options:{deleteMedia:boolean;deleteTranscript:boolean}):Promise<void>;
  deleteJobs(ids:string[],options:import('./workspace').DeletionOptions):Promise<void>;
  setJobTags(id:string,tags:string[]): Promise<void>;
  clearCompleted(options:import('./workspace').DeletionOptions,ids:string[]): Promise<void>;
  relinkTranscript(id:string):Promise<MediaFile|null>;
  transcriptPlayback(value:{id:string;time:number}|null):Promise<void>;
  transcript(id: string): Promise<Transcript>;
  saveTranscript(id: string, transcript: Transcript): Promise<void>;
  openPath(path: string, action: 'file' | 'folder' | 'copy'): Promise<void>;
  logs(action: 'clear' | 'copy' | 'save' | 'folder'): Promise<void>;
  onUpdate(callback: (event: {notice?:string;noticeKind?:'success'|'info'|'error';recordingControl?:{id:string;action:'pause'|'resume'|'stop'};backupProgress?:{stage:string;done:number;total:number}|null;jobs?: Job[]; log?: LogEntry;download?:import('./workspace').ModelDownload;captureSourcesChanged?:boolean;recordingsChanged?:boolean;captureSignal?:{sessionId:string;type:string;sdp?:string}}) => void): () => void;
}
declare global { interface Window { desktop: DesktopAPI } }
