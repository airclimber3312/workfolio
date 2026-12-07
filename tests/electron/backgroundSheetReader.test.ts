import {it,expect,vi} from "vitest";
import {Worker} from "node:worker_threads";
import fs from "node:fs";import os from "node:os";import path from "node:path";
import ts from "typescript";
import {readSheetTab} from "../../electron/features/career/readSheetTab";
import {backgroundSheetRead} from "../../electron/features/career/backgroundSheetReader";
import {profileRequestContext} from "../../electron/features/career/profileConcurrency";
it("reads only the requested tab with no Drive revision or Links download",async()=>{
 const request=vi.fn(async(url:string)=>url.includes("/values/")?{values:[["Date","Count"],["10/26/2026",3]]}:{sheets:[{properties:{title:"Overview",gridProperties:{rowCount:1000000}}},{properties:{title:"A - Blacklist"}}]});
 expect((await readSheetTab("sheet","Overview",request)).rows).toEqual([["Date","Count"],["10/26/2026","3"]]);
 expect(request).toHaveBeenCalledTimes(2);expect(request.mock.calls[1][0]).toContain("Overview");expect(request.mock.calls.some(call=>call[0].includes("drive/v3"))).toBe(false);
});
it("splits oversized ranges adaptively and preserves data after empty rows",async()=>{
 const request=vi.fn(async(url:string)=>{
  if(!url.includes("/values/"))return{sheets:[{properties:{title:"Blacklist",gridProperties:{rowCount:1024}}}]};
  const range=decodeURIComponent(url);
  if(range.includes("!A:F"))throw new Error("API response exceeds 2 MB.");
  if(range.includes("!A1:F512"))return{values:[]};
  if(range.includes("!A513:F1024"))return{values:[...Array.from({length:187},()=>[]),["Company at row 700"]]};
  throw new Error("Unexpected range");
 });
 const result=await readSheetTab("sheet","Blacklist",request);expect(result.rows).toHaveLength(700);expect(result.rows[699]).toEqual(["Company at row 700"]);expect(request).toHaveBeenCalledTimes(4);
});
it("runs the actual reader entry in a worker, shares read permits, and keeps the main event loop responsive",async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),"workfolio-read-worker-"));
 try{
  for(const name of ["sheetReadWorker","readSheetTab","sheetTabs"]){const source=fs.readFileSync(path.resolve("electron/features/career",name+".ts"),"utf8");fs.writeFileSync(path.join(folder,name+".js"),ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText);}
  fs.writeFileSync(path.join(folder,"poe.js"),`exports.apiJson=async(url,init,attempt,options)=>{await options.beforeAttempt();if(url.includes('/values/')){options.onRateLimit();await options.beforeAttempt();Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,150);return{values:[['Worker result']]};}return{sheets:[{properties:{title:'Overview'}}]};};`);
  const permits=vi.fn(async()=>{}), reportRateLimit=vi.fn();let completed=false;
  const pending=profileRequestContext.run(reportRateLimit,()=>backgroundSheetRead("fixture","Overview","fixture-token",permits,(_file,data)=>new Worker(path.join(folder,"sheetReadWorker.js"),{workerData:data}))).then(result=>{completed=true;return result;});
  await new Promise<void>(resolve=>setImmediate(resolve));expect(completed).toBe(false);
  expect((await pending).rows).toEqual([["Worker result"]]);expect(permits).toHaveBeenCalledTimes(3);expect(reportRateLimit).toHaveBeenCalledOnce();
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
it("reports a reader that exits without a result rather than leaving loading stuck",async()=>{
 await expect(backgroundSheetRead("fixture","Overview","fixture-token",async()=>{},()=>new Worker("process.exit(0)",{eval:true}))).rejects.toThrow("exited before completing");
});
