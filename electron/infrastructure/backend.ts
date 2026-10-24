import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { app } from 'electron';
import type { BackendEvent, Settings } from '../../shared/schema';

export class Backend extends EventEmitter {
  assistant?: (data:Record<string,unknown>)=>Promise<unknown>;
  private child?: ChildProcessWithoutNullStreams;
  private starting?: Promise<void>;
  private pending = new Map<string, {resolve: (data: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout}>();
  private secrets = new Set<string>();
  private closed = false;
  private preparingRequests=0;
  constructor(private root: string, private settings: () => Settings, private streaming = false, private notes = false, private beforeRequest?:(type:string,data:Record<string,unknown>)=>Promise<void>) { super(); }
  hasPending(){return this.pending.size>0||this.preparingRequests>0;}
  protectSecret(value?:string){if(value)this.secrets.add(value);}
  redact(value: string) { for (const secret of this.secrets) value = value.split(secret).join('[REDACTED]'); return value.replace(/hf_[A-Za-z0-9]+/g, '[REDACTED]'); }
  async ready() {
    if (this.closed) throw new Error('Application is shutting down.');
    if (this.starting) return this.starting;
    if (this.child) return;
    this.starting = new Promise<void>((resolve, reject) => {
      const python = this.python();
      const command = app.isPackaged ? path.join(process.resourcesPath, 'backend', 'transcriber-backend.exe') : python;
      const args = app.isPackaged ? [] : ['-u', path.join(app.getAppPath(), 'backend', 'main.py')];
      if (this.streaming) args.push('--streaming');
      if (this.notes) args.push('--notes');
      const developmentFFmpeg=path.join(app.getAppPath(),'resources','ffmpeg');
      const ffmpegDir = app.isPackaged ? path.join(process.resourcesPath, 'ffmpeg') : fs.existsSync(path.join(developmentFFmpeg,'ffmpeg.exe')) ? developmentFFmpeg : undefined;
      const child = spawn(command, args, {shell: false, windowsHide: true, env: {...process.env, PYTHONIOENCODING: 'utf-8', TRANSCRIBER_DATA: this.root, ...(ffmpegDir ? {TRANSCRIBER_FFMPEG_DIR: ffmpegDir} : {})}});
      this.child = child;
      const timer = setTimeout(() => { child.kill(); reject(new Error(app.isPackaged ? 'The local AI backend did not start. Check Diagnostics and retry; Windows may take longer to scan bundled libraries on first startup.' : 'Python backend did not start. Check the Python path in Settings.')); }, app.isPackaged ? 120000 : 30000);
      readline.createInterface({input: child.stdout}).on('line', line => {
        try {
          if (line.length > 64 * 1024 * 1024) throw new Error('Oversized backend response');
          const event: BackendEvent = JSON.parse(this.redact(line));
          if (event.type === 'ready') { clearTimeout(timer); resolve(); }
          else if (event.type === 'response' && event.requestId) {
            const pending = this.pending.get(event.requestId);
            if (pending) { clearTimeout(pending.timer); this.pending.delete(event.requestId); event.error ? pending.reject(new Error(event.error)) : pending.resolve(event.data); }
            if (event.details) this.emit('event', {type: 'debug', message: event.details});
          } else this.emit('event', event);
        } catch { this.emit('event', {type: 'debug', message: 'Backend emitted an invalid protocol message.'}); }
      });
      readline.createInterface({input: child.stderr}).on('line', message => this.emit('event', {type: 'debug', message: this.redact(message)}));
      child.on('error', error => { clearTimeout(timer); reject(new Error(`Could not launch the Python backend: ${error.message}. Set the interpreter path in Settings.`)); });
      child.on('exit', code => {
        clearTimeout(timer); this.child = undefined;
        const error = new Error(`Python backend stopped (exit ${code}). Check System and Settings.`);
        reject(error);
        for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
        this.pending.clear();
        this.emit('exit', error);
      });
      child.stdin.on('error', error => this.emit('event', {type: 'debug', message: this.redact(error.message)}));
    });
    try { await this.starting; } finally { this.starting = undefined; }
  }
  private python() {
    const custom = this.settings().pythonPath || process.env.TRANSCRIBER_PYTHON;
    if (custom) return custom;
    const virtual = path.join(app.getAppPath(), '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    if (fs.existsSync(virtual)) return virtual;
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
      const base = path.join(process.env.LOCALAPPDATA, 'Programs', 'Python');
      if (fs.existsSync(base)) {
        const candidates = fs.readdirSync(base).sort().reverse().map(name => path.join(base, name, 'python.exe'));
        const found = candidates.find(file => fs.existsSync(file));
        if (found) return found;
      }
    }
    return process.platform === 'win32' ? 'python' : 'python3';
  }
  async send(message: Record<string, unknown>) {
    if (typeof message.token === 'string') this.secrets.add(message.token);
    const account=message.account as {password?:string}|undefined;if(account?.password)this.secrets.add(account.password);
    await this.ready();
    this.child!.stdin.write(JSON.stringify(message) + '\n');
  }
  async request(type: string, data: Record<string, unknown> = {}): Promise<any> {
    this.preparingRequests++;
    try {
    await this.beforeRequest?.(type,data);
    if(type==='makeNotes'&&this.assistant&&typeof data.model==='string'&&/^(poe|openai|openrouter|claude):/.test(data.model))return await this.assistant(data);
    await this.ready();
    const requestId = randomUUID();
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(requestId); reject(new Error('The backend request timed out. Check Diagnostics.')); }, ['makeNotes','noteModelPrepare','modelDownload'].includes(type)?3600000:type==='liveStart'?900000:180000);
      this.pending.set(requestId, {resolve, reject, timer});
      this.send({type, requestId, ...data}).catch(error => { clearTimeout(timer); this.pending.delete(requestId); reject(error); });
    });
    } finally {this.preparingRequests--;}
  }
  async restartAndWait(){const child=this.child;if(!child)return;await new Promise<void>(resolve=>{const timer=setTimeout(()=>child.kill(),10000);child.once('exit',()=>{clearTimeout(timer);resolve();});child.stdin.write('{"type":"shutdown"}\n');});}
  restart() { this.child?.stdin.write('{"type":"shutdown"}\n'); }
  stop() { this.closed = true; this.child?.stdin.write('{"type":"shutdown"}\n'); return this.child; }
}
