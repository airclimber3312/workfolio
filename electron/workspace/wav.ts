import fs from 'node:fs';
export class WavWriter{
 private fd:number;frames=0;private closed=false;
 constructor(readonly path:string){this.fd=fs.openSync(path,'wx');this.header();}
 private header(){const bytes=this.frames*2,header=Buffer.alloc(44);header.write('RIFF');header.writeUInt32LE(36+bytes,4);header.write('WAVE',8);header.write('fmt ',12);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(16000,24);header.writeUInt32LE(32000,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(bytes,40);fs.writeSync(this.fd,header,0,44,0);}
 append(pcm:Buffer,startFrame=this.frames){if(this.closed)throw Error('Recording is closed.');if(pcm.length%2)throw Error('Invalid PCM sample alignment.');if(this.frames>16000*24*3600)throw Error('Recording reached the 24-hour WAV limit.');let gap=Math.max(0,startFrame-this.frames);const silence=Buffer.alloc(32000);while(gap){const count=Math.min(gap,16000);fs.writeSync(this.fd,silence,0,count*2,44+this.frames*2);this.frames+=count;gap-=count;}const skip=Math.min(pcm.length,Math.max(0,this.frames-startFrame)*2);if(skip<pcm.length){fs.writeSync(this.fd,pcm,skip,pcm.length-skip,44+this.frames*2);this.frames+=(pcm.length-skip)/2;}this.header();}
 close(endFrames=this.frames){if(this.closed)return;if(endFrames>this.frames)this.append(Buffer.alloc(0),endFrames);this.header();fs.fsyncSync(this.fd);fs.closeSync(this.fd);this.closed=true;}
}
