import {z} from 'zod';
import type {Row,LiveStart} from './domain';
export const liveStartSchema=z.object({
 title:z.string().trim().min(1).max(1000),mode:z.enum(['microphone','system','application','chrome']),microphone:z.boolean(),
 processId:z.number().int().positive().optional(),meetingId:z.string().uuid().optional(),profileId:z.string().uuid().optional(),
 model:z.enum(['tiny','tiny.en','base','base.en','small','small.en','medium','medium.en','large-v3','large-v3-turbo','turbo']),
 device:z.enum(['auto','cpu','cuda']),language:z.string().max(30).nullable(),latency:z.enum(['low','balanced','accuracy']),
 transcribe:z.boolean(),videoSourceId:z.string().max(1000).optional(),finalize:z.boolean()
}).strict();
export interface LiveAPI{
 sources():Promise<{processes:Row[];screens:Row[];helperAvailable:boolean}>;
 sessions():Promise<Row[]>;
 start(input:LiveStart):Promise<Row>;
 action(id:string,action:'pause'|'resume'|'stop'|'mark'|'microphone'|'remote'|'transcribe'|'finalize',value?:boolean):Promise<void>;
 video(id:string,bytes:ArrayBuffer):Promise<void>;
 armDisplay(sourceId:string):Promise<void>;
 recordingAction(id:string,action:'play'|'transcribe'|'diarize'|'folder'|'file'|'delete'):Promise<string|void>;
 pairing():Promise<{port:number;token:string}>;
 onUpdate(callback:(session:Row)=>void):()=>void;
}
