export interface ActionNotice {message:string;kind:'success'|'info'|'error'}
const messages:Record<string,string>={
 'job:rename':'Transcript and source media renamed.', 'jobs:tags':'Transcript tags saved.',
 'recording:rename':'Recording renamed.', 'recording:tags':'Recording tags saved.',
 'recording:open':'Media opened.', 'recording:folder':'Recording folder opened.',
 'note:save':'Note saved.', 'note:delete':'Note deleted.', 'notes:delete':'Notes deleted.',
 'note:attach':'Attachments added.', 'clipboard:write':'Copied to clipboard.',
 'models:download':'Model downloaded.', 'models:remove':'Model deleted.', 'models:delete':'Model deleted.',
 'note:assist':'AI result generated.', 'notes:modelPrepare':'AI engine and model ready.',
 'jobs:delete':'History deletion completed.', 'jobs:deleteMany':'Selected history deleted.',
 'jobs:clear':'History cleared.', 'recordings:delete':'Recording deletion completed.',
 'recording:export':'Live transcript exported.', 'transcript:save':'Transcript saved.',
 'note:transcript':'AI note created.', 'files:add':'Media added.', 'files:select':'Media added.',
 'notes:deleteAll':'All notes deleted.', 'note:asset:open':'Attachment opened.',
 'path:open':'File action completed.', 'cache:clear':'Cache cleared.'
};
/** Called only after the handler resolves. Preparatory settings saves and capture setup stay silent. */
export function completedActionNotice(channel:string,args:unknown[],result:unknown):ActionNotice|undefined {
 if(result===null||result===false||(Array.isArray(result)&&!result.length))return;
 if(channel==='settings:file')return {message:args[0]==='export'?'Settings exported.':'Settings imported.',kind:'success'};
 if(channel==='recording:paused')return {message:args[1]?'Recording paused.':'Recording resumed.',kind:'info'};
 if(channel==='jobs:enqueue'||channel==='recording:transcribe')return {message:'Transcription queued.',kind:'info'};
 if(channel==='jobs:action'){
  const message:Record<string,string>={cancel:'Cancellation requested.',retry:'Transcription retry queued.',retryDiarization:'Speaker detection queued.',export:'Export queued.',remove:'History removed.'};
  return message[String(args[1])]?{message:message[String(args[1])],kind:'info'}:undefined;
 }
 if(messages[channel])return {message:messages[channel],kind:'success'};
}
