import {app} from 'electron';
import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import fs from 'node:fs';
import readline from 'node:readline';
export class LiveBackend extends EventEmitter{
 private child?:ChildProcessWithoutNullStreams;private starting?:Promise<void>;
 constructor(private root:string,private python:()=>string){super();}
 async ready(){if(this.starting)return this.starting;if(this.child)return;
  this.starting=new Promise<void>((resolve,reject)=>{const virtual=path.join(app.getAppPath(),'.venv','Scripts','python.exe'),command=app.isPackaged?path.join(process.resourcesPath,'backend','transcriber-backend.exe'):this.python()||(fs.existsSync(virtual)?virtual:'python'),args=app.isPackaged?['--live']:['-u',path.join(app.getAppPath(),'backend','main.py'),'--live'];
   const child=this.child=spawn(command,args,{windowsHide:true,shell:false,env:{...process.env,TRANSCRIBER_DATA:this.root,PYTHONIOENCODING:'utf-8',TRANSCRIBER_FFMPEG_DIR:path.join(app.isPackaged?process.resourcesPath:path.join(app.getAppPath(),'resources'),'ffmpeg')}});const timeout=setTimeout(()=>{child.kill();reject(Error('Live worker startup timed out.'));},30000);
   readline.createInterface({input:child.stdout}).on('line',line=>{try{const event=JSON.parse(line);if(event.type==='ready'){clearTimeout(timeout);resolve();}else this.emit('event',event);}catch{}});
   readline.createInterface({input:child.stderr}).on('line',line=>this.emit('debug',line));
   child.on('error',error=>{clearTimeout(timeout);reject(error);});child.on('exit',code=>{clearTimeout(timeout);this.child=undefined;reject(Error('Live worker exited ('+code+').'));this.emit('event',{type:'liveError',message:'Live transcription worker stopped. Recording continues.'});});child.stdin.on('error',()=>{});
  });try{await this.starting;}finally{this.starting=undefined;}
 }
 async send(message:any){await this.ready();if(this.child!.stdin.writableLength>2*1024*1024)throw Error('Live transcription is behind. Recording continues.');this.child!.stdin.write(JSON.stringify(message)+'\n');}
 async flush(sessionId:string){const done=new Promise<void>(resolve=>{const listener=(event:any)=>{if(event.type==='liveStopped'&&event.sessionId===sessionId){clearTimeout(timeout);this.removeListener('event',listener);resolve();}};const timeout=setTimeout(()=>{this.removeListener('event',listener);resolve();},30000);this.on('event',listener);});await this.send({type:'stopSession',sessionId});await done;}
 async stop(){const child=this.child;if(!child)return;child.stdin.end('{"type":"shutdown"}\n');await new Promise<void>(resolve=>{const timeout=setTimeout(()=>{child.kill();resolve();},10000);child.once('exit',()=>{clearTimeout(timeout);resolve();});});}
}
