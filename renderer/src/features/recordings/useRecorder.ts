import { useEffect, useRef, useState } from 'react';
import type { CaptureOptions, Recording } from '../../../../shared/workspace';
import type { DesktopState } from '../../hooks/useDesktop';

interface Running {failure?:string;recorder:MediaRecorder;streams:MediaStream[];microphoneTracks:MediaStreamTrack[];context:AudioContext;node?:AudioWorkletNode;disk:Promise<void>;live:Promise<void>;pending:number;liveStopped:boolean;stopping:boolean;changingPause:boolean;flush?:()=>void;pendingFlush?:Promise<void>;stopTimer?:number;release?:()=>void}

interface RecordingControls {
 microphoneMuted?: boolean;
 stopAt?: number;
}

async function pauseWorklet(session:Running){
 const node=session.node;
 if(!node)return;
 if(session.pendingFlush)return session.pendingFlush;
 const pending=new Promise<void>(resolve=>{
  const timeout=window.setTimeout(resolve,2000);
  session.flush=()=>{window.clearTimeout(timeout);resolve();};
  node.port.postMessage('pause');
 });
 session.pendingFlush=pending;
 try{await pending;}finally{session.pendingFlush=undefined;session.flush=undefined;}
}
async function browserStream(sourceId:string,id:string):Promise<{stream:MediaStream;release:()=>void}>{
 // Chromium needs a media sink to pull remote audio into Web Audio; keep it muted.
 const peer=new RTCPeerConnection({iceServers:[]}),stream=new MediaStream(),sink=new Audio();sink.muted=true;sink.srcObject=stream;let unsubscribe=()=>{};
 const release=()=>{unsubscribe();sink.pause();sink.srcObject=null;peer.close();void window.desktop.releaseBrowserCapture(id).catch(()=>{});};
 try{await new Promise<void>((resolve,reject)=>{
 const timeout=setTimeout(()=>reject(new Error('Browser capture connection timed out. Choose the source again.')),30000);
 peer.ontrack=e=>stream.addTrack(e.track);
 peer.onconnectionstatechange=()=>{if(peer.connectionState==='connected'){clearTimeout(timeout);resolve();}else if(peer.connectionState==='failed'){clearTimeout(timeout);reject(new Error('Browser capture disconnected.'));stream.getTracks().forEach(t=>{t.dispatchEvent(new Event('ended'));t.stop();});}};
 unsubscribe=window.desktop.onUpdate(event=>{const signal=event.captureSignal;if(signal?.sessionId!==id)return;if(signal.type==='offer')void(async()=>{await peer.setRemoteDescription({type:'offer',sdp:signal.sdp});await peer.setLocalDescription(await peer.createAnswer());if(peer.iceGatheringState!=='complete')await new Promise<void>(done=>{const timer=setTimeout(done,7000);peer.addEventListener('icegatheringstatechange',()=>{if(peer.iceGatheringState==='complete'){clearTimeout(timer);done();}});});await window.desktop.answerBrowserCapture(id,peer.localDescription!.sdp);})().catch(error=>{clearTimeout(timeout);reject(error);});else{clearTimeout(timeout);reject(new Error(signal.sdp||'Browser sharing ended.'));stream.getTracks().forEach(t=>{t.dispatchEvent(new Event('ended'));t.stop();});}});
 void window.desktop.requestBrowserCapture(sourceId,id).catch(error=>{clearTimeout(timeout);reject(error);});
 });if(stream.getAudioTracks().length)await sink.play();return {stream,release};}catch(error){release();throw error;}
}
export function useRecorder(state:DesktopState){
 const [recordings,setRecordings]=useState<Recording[]>([]),[partials,setPartials]=useState<Record<string,string>>({}),[starting,setStarting]=useState(false),[finishing,setFinishing]=useState<string[]>([]),[changingPause,setChangingPause]=useState<string[]>([]);
 const [controls,setControls]=useState<Record<string,RecordingControls>>({});
 const running=useRef(new Map<string,Running>());
 const refresh=async()=>{const incoming=await window.desktop.recordings();setRecordings(previous=>incoming.map(row=>{const live=previous.find(item=>item.id===row.id&&item.status==='recording');return live&&row.status==='recording'&&live.segments.length>row.segments.length?{...row,segments:live.segments}:row;}));};
 useEffect(()=>window.desktop.onUpdate(event=>{if(event.recordingsChanged)void state.run(refresh);}),[state.run]);
 useEffect(()=>{if(state.loaded)void state.run(refresh);},[state.loaded]);
 const patch=(id:string,change:Partial<Recording>)=>setRecordings(list=>list.map(r=>r.id===id?{...r,...change}:r));
 const stop=async(id:string)=>{
  const session=running.current.get(id);if(!session||session.stopping)return;session.stopping=true;setFinishing(ids=>[...ids,id]);
  window.clearTimeout(session.stopTimer);
  try{
   const mediaStopped=session.recorder.state==='inactive'?undefined:new Promise<void>(resolve=>{
    session.recorder.addEventListener('stop',()=>resolve(),{once:true});
    session.recorder.stop();
   });
   await Promise.all([mediaStopped,pauseWorklet(session)]);
   session.streams.forEach(s=>s.getTracks().forEach(t=>t.stop()));session.node?.disconnect();await session.context.close();
   await session.disk;await session.live;
   const result=await window.desktop.finishRecording(id);patch(id,result);setPartials(p=>({...p,[id]:''}));
   if(result.error||session.failure)state.setError(result.error||session.failure!);else state.setNotice(result.notesPending?'Recording and live transcript saved. AI notes are generating.':result.options.transcribe?'Recording and live transcript saved.':'Recording saved.');
   if(result.notesPending)await refresh();
  }finally{
   session.release?.();running.current.delete(id);setFinishing(ids=>ids.filter(v=>v!==id));
   setControls(previous=>{const next={...previous};delete next[id];return next;});
  }
 };
 const setMicrophoneMuted=(id:string,muted:boolean)=>{
  const session=running.current.get(id);
  if(!session?.microphoneTracks.length||session.stopping)return;
  for(const track of session.microphoneTracks)track.enabled=!muted;
  setControls(previous=>({...previous,[id]:{...previous[id],microphoneMuted:muted}}));
 };
 const setPaused=async(id:string,paused:boolean)=>{
  const session=running.current.get(id);if(!session||session.stopping||session.changingPause)return;
  session.changingPause=true;setChangingPause(ids=>[...ids,id]);
  try{
   if(paused&&session.recorder.state==='recording'){
    session.recorder.pause();
    await pauseWorklet(session);
   }else if(!paused&&session.recorder.state==='paused'){
    session.node?.port.postMessage('resume');session.recorder.resume();
   }
   if(!session.stopping){
    const {pausedAt,pausedDuration}=await window.desktop.setRecordingPaused(id,paused);
    if(!session.stopping)patch(id,{pausedAt,pausedDuration});
   }
  }catch(error){
   if(session.stopping)return;
   // A failed persistence update must not leave the UI and capture in different states.
   await stop(id);throw error;
  }finally{session.changingPause=false;setChangingPause(ids=>ids.filter(value=>value!==id));}
 };
 const start=async(options:CaptureOptions)=>{
  setStarting(true);let recording:Recording|undefined;const streams:MediaStream[]=[];let context:AudioContext|undefined;let release:(()=>void)|undefined;
  try{
   // Prepare the recognizer before accepting audio; each stream retains its decoder state.
   await window.desktop.saveSettings(state.settings);recording=await window.desktop.beginRecording(options);options=recording.options;const id=recording.id;setRecordings(list=>[recording!,...list]);
   if(recording.warning)state.setNotice(recording.warning);
   let display:MediaStream|undefined,microphone:MediaStream|undefined,system:MediaStream|undefined;
   if(options.screen||options.sourceAudio){if(!options.sourceId)throw new Error('Choose a screen, window or Chrome tab.');if(options.sourceId.startsWith('browser:')){const connection=await browserStream(options.sourceId,id);display=connection.stream;release=connection.release;}else{await window.desktop.prepareCapture(options.sourceId,options.systemAudio);display=await navigator.mediaDevices.getDisplayMedia({video:true,audio:options.systemAudio});}streams.push(display);if((options.sourceAudio||(!options.sourceId.startsWith('browser:')&&options.systemAudio))&&!display.getAudioTracks().length)throw new Error('Audio is unavailable for this source. Choose it again with audio enabled.');}
   if(options.systemAudio){
    if(display&&!options.sourceId?.startsWith('browser:'))system=display;
    else {await window.desktop.prepareSystemAudio();system=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});streams.push(system);system.getVideoTracks().forEach(track=>{track.stop();system!.removeTrack(track);});}
    if(!system.getAudioTracks().length)throw new Error('System audio is unavailable on this machine.');
   }
   if(options.microphone){try{microphone=await navigator.mediaDevices.getUserMedia({audio:{...(options.microphoneDeviceId?{deviceId:{exact:options.microphoneDeviceId}}:{}),echoCancellation:true,noiseSuppression:true},video:false});}catch(error){throw new Error(options.microphoneDeviceId?'The selected microphone/audio input is unavailable. Detect devices and choose another input.':'Microphone access failed. Check Windows microphone permissions and the default input device.');}streams.push(microphone);}
   context=new AudioContext({sampleRate:16000});await context.resume();if(context.sampleRate!==16000)throw new Error('A 16 kHz audio context is required for live transcription.');
   const mix=context.createMediaStreamDestination();let hasAudio=false;
   for(const stream of [options.sourceAudio?display:undefined,system,microphone])if(stream?.getAudioTracks().length){context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(mix);hasAudio=true;}
   const output=new MediaStream([...(options.screen&&display?display.getVideoTracks():[]),...(hasAudio?mix.stream.getAudioTracks():[])]);
   const preferred=options.screen?'video/webm;codecs=vp9,opus':'audio/webm;codecs=opus';const mimeType=[preferred,options.screen?'video/webm;codecs=vp8,opus':'audio/webm',options.screen?'video/webm':'audio/webm;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));if(!mimeType)throw new Error('This runtime does not support the selected recording format.');
   if(!options.screen&&output.getVideoTracks().length)throw new Error('Audio-only capture must not contain video tracks.');
   const recorder=new MediaRecorder(output,{mimeType,...(options.screen?{videoBitsPerSecond:4000000}:{audioBitsPerSecond:128000})});
   const microphoneTracks=microphone?.getAudioTracks()??[];
   const session:Running={recorder,streams,microphoneTracks,context,release,disk:Promise.resolve(),live:Promise.resolve(),pending:0,liveStopped:false,stopping:false,changingPause:false};running.current.set(id,session);
   recorder.ondataavailable=e=>{if(e.data.size)session.disk=session.disk.then(async()=>{await window.desktop.appendRecording(id,new Uint8Array(await e.data.arrayBuffer()));}).catch(error=>{session.failure='Recording could not be saved: '+error.message;state.setError(session.failure);void state.run(()=>stop(id));});};
   recorder.onerror=()=>{session.failure='Media recording failed. Captured data will be retained.';state.setError(session.failure);void state.run(()=>stop(id));};
   if(options.transcribe&&hasAudio){
    await context.audioWorklet.addModule(new URL('../../audio/pcm-worklet.js',import.meta.url).href);
    const node=new AudioWorkletNode(context,'pcm-stream');session.node=node;context.createMediaStreamSource(mix.stream).connect(node);const mute=context.createGain();mute.gain.value=0;node.connect(mute).connect(context.destination);
    node.port.onmessage=e=>{
     if(e.data==='flushed'){session.flush?.();return;}if(session.liveStopped)return;
     // Never drop PCM and continue as though it were contiguous. Stop the live stream on overload; media still records.
     if(session.pending>=20){session.liveStopped=true;const reason='Live recognition fell behind. Media is still recording; use file transcription after stopping.';patch(id,{error:reason});state.setError(reason);void window.desktop.haltLive(id,reason).catch(error=>state.setError(error.message));return;}
     session.pending++;
     session.live=session.live.then(async()=>{if(session.liveStopped)return;const result=await window.desktop.liveTranscribe(id,e.data);setPartials(p=>({...p,[id]:result.partial}));if(result.segments.length)setRecordings(list=>list.map(r=>r.id===id?{...r,segments:[...r.segments,...result.segments]}:r));}).catch(error=>{session.liveStopped=true;patch(id,{error:error.message});state.setError('Live transcription stopped: '+error.message);void window.desktop.haltLive(id,error.message).catch(()=>{});}).finally(()=>{session.pending--;});
    };
   }
   microphoneTracks.forEach(track=>track.addEventListener('ended',()=>{if(!session.stopping){void state.run(()=>stop(id)).then(()=>state.setError('The selected audio input disconnected. Captured media was retained.'));}},{once:true}));
   recorder.start(1000);
   const stopAfterMs=options.stopAfterMinutes===undefined?undefined:options.stopAfterMinutes*60_000;
   const stopAt=stopAfterMs===undefined?undefined:Date.now()+stopAfterMs;
   if(stopAfterMs!==undefined)session.stopTimer=window.setTimeout(()=>void state.run(()=>stop(id)),stopAfterMs);
   setControls(previous=>({...previous,[id]:{microphoneMuted:microphoneTracks.length?false:undefined,stopAt}}));
   state.setNotice('Recording started.');if(options.screen)display?.getVideoTracks()[0]?.addEventListener('ended',()=>void state.run(()=>stop(id)),{once:true});else if(options.sourceAudio)display?.getAudioTracks()[0]?.addEventListener('ended',()=>void state.run(()=>stop(id)),{once:true});return id;
  }catch(error){release?.();streams.forEach(s=>s.getTracks().forEach(t=>t.stop()));if(context&&context.state!=='closed')await context.close();if(recording){running.current.delete(recording.id);await window.desktop.finishRecording(recording.id);await refresh();}throw error;}finally{setStarting(false);}
 };
 useEffect(()=>window.desktop.onUpdate(event=>{
  if(!event.recordingControl)return;
  const {id,action}=event.recordingControl;
  if(action==='mute'||action==='unmute')setMicrophoneMuted(id,action==='mute');
  else void state.run(()=>action==='stop'?stop(id):setPaused(id,action==='pause'));
 }));
 useEffect(()=>{void window.desktop.recordingToolbar(recordings.filter(row=>controls[row.id]&&(row.status==='recording'||finishing.includes(row.id))).map(row=>({id:row.id,name:row.name,paused:row.pausedAt!==undefined,busy:finishing.includes(row.id)||changingPause.includes(row.id),microphoneMuted:controls[row.id].microphoneMuted}))).catch(()=>{});},[recordings,controls,finishing,changingPause,state.settings.floatingRecordingToolbar]);
 const setTags=async(id:string,tags:string[])=>{const saved=await window.desktop.setRecordingTags(id,tags);patch(id,{tags:saved});};
 return {setPaused,setMicrophoneMuted,setTags,recordings,controls,partials,starting,finishing,changingPause,start,stop,refresh,active:recordings.filter(r=>r.status==='recording')};
}
export type RecorderState=ReturnType<typeof useRecorder>;
