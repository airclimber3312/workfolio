import { Worker } from 'node:worker_threads';
import { randomUUID,createHash } from 'node:crypto';
import path from 'node:path';
import type { EntityName,Row } from '../../shared/domain';
export function stableId(namespace:string,value:string){const hex=createHash('sha256').update(namespace+'\0'+value).digest('hex');return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-a'+hex.slice(17,20)+'-'+hex.slice(20,32);}
export class Repository {
 private worker:Worker;private failure?:Error;private closed=false;private pending=new Map<string,{resolve:(data:any)=>void;reject:(e:Error)=>void}>();
 constructor(root:string){this.worker=new Worker(path.join(__dirname,'database-worker.js'),{workerData:{path:path.join(root,'workfolio.sqlite')}});this.worker.on('message',({requestId,data,error})=>{const waiter=this.pending.get(requestId);if(waiter){this.pending.delete(requestId);error?waiter.reject(new Error(error)):waiter.resolve(data);}});this.worker.on('exit',code=>{if(!this.closed){this.failure=new Error('Workspace database worker stopped ('+code+').');for(const p of this.pending.values())p.reject(this.failure);this.pending.clear();}});this.worker.on('error',error=>{this.failure=error;for(const p of this.pending.values())p.reject(error);this.pending.clear();});}
 request(action:string,args:any={}):Promise<any>{if(this.failure)return Promise.reject(this.failure);if(this.closed)return Promise.reject(new Error('Workspace database is closed.'));return new Promise((resolve,reject)=>{const requestId=randomUUID();this.pending.set(requestId,{resolve,reject});this.worker.postMessage({requestId,action,args});});}
 list(entity:EntityName,query:any={}):Promise<Row[]>{return this.request('list',{entity,...query});}
 get(entity:EntityName,id:string):Promise<Row|null>{return this.request('get',{entity,id});}
 save(entity:EntityName,value:any):Promise<Row>{return this.request('save',{entity,value});}
 batch(items:{entity:EntityName;value:any}[]):Promise<Row[]>{return this.request('batch',{items});}
 remove(entity:EntityName,id:string){return this.request('remove',{entity,id});}
 async close(){await this.request('close');this.closed=true;await this.worker.terminate();}
}
