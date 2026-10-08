import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import { defaults, settingsSchema, type Job, type Settings } from '../../shared/schema';

export function atomicJSON(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), {mode: 0o600});
  fs.renameSync(temporary, file);
}
export class Storage {
  constructor(readonly root: string) { fs.mkdirSync(root, {recursive: true}); }
  private read(name: string): unknown { try { return JSON.parse(fs.readFileSync(path.join(this.root, name), 'utf8')); } catch { return undefined; } }
  settings(): Settings { const value=this.read('settings.json') as Record<string,unknown>|undefined;const migrated=value&&value.recordSourceAudio===undefined?{...value,recordSourceAudio:value.recordSystemAudio??true,recordSystemAudio:false}:value;const parsed = settingsSchema.safeParse(migrated && !migrated.workspaceVersion ? {...migrated,workspaceVersion:2,theme:'light',transcriptView:'flow'} : migrated); return parsed.success ? parsed.data : structuredClone(defaults); }
  saveSettings(value: unknown) { const settings = settingsSchema.parse(value); atomicJSON(path.join(this.root, 'settings.json'), settings); return settings; }
  jobs(): Job[] {
    const value = this.read('jobs.json');
    if (!Array.isArray(value)) return [];
    return value.filter((j): j is Job => !!j && typeof j.id === 'string' && typeof j.media?.path === 'string' && settingsSchema.safeParse(j.settings).success).map(j => ['Queued', 'Completed', 'Failed', 'Cancelled'].includes(j.state) ? j : {...j, state: 'Cancelled', message: 'Interrupted when the application closed; retry to resume cached stages.', endedAt: Date.now()});
  }
  saveJobs(jobs: Job[]) { atomicJSON(path.join(this.root, 'jobs.json'), jobs); }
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
