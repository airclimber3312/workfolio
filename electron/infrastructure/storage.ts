import fs from 'node:fs';
import path from 'node:path';
import {isolateTranscriptHistory} from '../features/transcription/ownership';
import {WorkspaceDatabase} from './database';
import { safeStorage } from 'electron';
import {noteModels} from '../../shared/noteModels';
import {cloudNoteModel} from '../../shared/noteProviders';
import { defaults, settingsSchema, type Job, type Settings } from '../../shared/schema';

export class Storage {
  readonly database:WorkspaceDatabase;
  constructor(readonly root: string) { this.database=new WorkspaceDatabase(root); }
  settings(): Settings { const value=this.database.settings() as Record<string,unknown>|undefined;const migrated=value&&value.recordSourceAudio===undefined?{...value,recordSourceAudio:value.recordSystemAudio??true,recordSystemAudio:false}:value;const parsed = settingsSchema.safeParse(migrated && !migrated.workspaceVersion ? {...migrated,workspaceVersion:2,theme:'light',transcriptView:'flow'} : migrated); return parsed.success ? {...parsed.data,liveModel:'nemotron-streaming',notesModel:cloudNoteModel(parsed.data.notesModel)||noteModels.some(model=>model.id===parsed.data.notesModel)?parsed.data.notesModel:'ollama:phi4-mini',diarizationModel:'pyannote/speaker-diarization-community-1',vadMethod:'silero'} : structuredClone(defaults); }
  saveSettings(value: unknown) { const settings = settingsSchema.parse(value); this.database.setSettings(settings); return settings; }
  jobs(): Job[] {
    const value = this.database.list<Job>('jobs');
    if (!Array.isArray(value)) return [];
    return isolateTranscriptHistory(this.root,this.database,value.filter((j): j is Job => !!j && typeof j.id === 'string' && typeof j.media?.path === 'string' && settingsSchema.safeParse(j.settings).success).map(j=>({...j,settings:settingsSchema.parse(j.settings)})).map(j => ['Queued', 'Completed', 'Failed', 'Cancelled'].includes(j.state) ? j : {...j, state: 'Cancelled', message: 'Interrupted when the application closed; retry to resume cached stages.', endedAt: Date.now()}));
  }
  saveJobs(jobs: Job[]) { this.database.replace('jobs',jobs); }
  saveJob(job: Job) {
    const {tags: _tags, ...data} = job;
    this.database.connection.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify(data), job.id);
  }
  tokenConfigured() { return fs.existsSync(path.join(this.root, 'token.enc')); }
  token() {
    if (!this.tokenConfigured()) return '';
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure token storage is unavailable on this computer.');
    return safeStorage.decryptString(fs.readFileSync(path.join(this.root, 'token.enc')));
  }
  saveToken(value: string) {
    if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw new Error('A secure operating-system credential store is required.');
    if (!value.startsWith('hf_') || value.length < 10 || value.length > 1000) throw new Error('Enter a valid Hugging Face token.');
    fs.writeFileSync(path.join(this.root, 'token.enc'), safeStorage.encryptString(value), {mode: 0o600});
  }
  removeToken() { fs.rmSync(path.join(this.root, 'token.enc'), {force: true}); }
}
