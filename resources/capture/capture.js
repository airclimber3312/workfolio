document.documentElement.dataset.theme=new URLSearchParams(location.search).get('theme')==='dark'?'dark':'light';
const params=new URLSearchParams(location.search),kind=params.get('kind')==='window'?'window':'tab',audio=params.get('audio')==='true',token=location.hash.slice(1);
history.replaceState(null,'',location.pathname+location.search);
const choose=document.querySelector('#choose'),status=document.querySelector('#status'),sources=new Map(),peers=new Map();
const ws=new WebSocket(`ws://${location.host}/?token=${encodeURIComponent(token)}`);
choose.textContent=kind==='tab'?'Choose Chrome tab':'Choose window';choose.disabled=true;
document.querySelector('#description').textContent=kind==='tab'?'Choose the Chrome tab to record. Its audio stays separate from other tabs and applications.':'Choose one window. Only window audio is requested; whole-desktop audio is excluded. Leave Share audio unchecked to record video only.';
const send=value=>{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(value));};
ws.onopen=()=>{choose.disabled=false;status.textContent='Connected. Choose your source, then return to Workfolio.';};
ws.onclose=()=>{choose.disabled=true;for(const id of [...sources.keys()])remove(id);status.textContent='Workfolio disconnected. Reopen the source picker from the app.';};
async function ice(peer){if(peer.iceGatheringState==='complete')return;await new Promise(resolve=>{const timer=setTimeout(resolve,7000);peer.addEventListener('icegatheringstatechange',()=>{if(peer.iceGatheringState==='complete'){clearTimeout(timer);resolve();}});});}
function remove(id){const s=sources.get(id);if(!s)return;sources.delete(id);s.stream.getTracks().forEach(t=>t.stop());s.element.remove();for(const [sessionId,p] of peers)if(p.sourceId===id){p.peer.close();peers.delete(sessionId);}send({type:'removed',sourceId:id});}
choose.onclick=async()=>{
 let stream;choose.disabled=true;
 try{
  const chrome=Number(navigator.userAgent.match(/(?:Chrome|Edg)\/(\d+)/)?.[1]||0);
  if(kind==='window'&&audio&&chrome<141)throw new Error('Window-only audio needs a current Chrome/Edge browser. Update the browser or select a Chrome tab instead.');
  stream=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:kind==='tab'?'browser':'window',frameRate:30},audio:audio?{suppressLocalAudioPlayback:false}:false,systemAudio:'exclude',windowAudio:kind==='window'&&audio?'window':'exclude',monitorTypeSurfaces:'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude',...(audio?{audioSelection:'preferred'}:{})});
  const actual=stream.getVideoTracks()[0]?.getSettings().displaySurface;
  if(actual!==(kind==='tab'?'browser':'window'))throw new Error(`Choose a ${kind==='tab'?'Chrome tab':'window'}, not an entire screen or another source type.`);
  const hasAudio=stream.getAudioTracks().length>0;
  const id=crypto.randomUUID(),name=document.querySelector('#name').value.trim()||stream.getVideoTracks()[0].label||'Chrome tab';
  const element=document.createElement('div');element.className='source';const heading=document.createElement('b');heading.textContent=name;const video=document.createElement('video');video.muted=true;video.autoplay=true;video.playsInline=true;video.srcObject=stream;const stop=document.createElement('button');stop.textContent='Stop sharing';stop.onclick=()=>remove(id);element.append(heading,video,stop);document.querySelector('#sources').append(element);sources.set(id,{stream,element});
  stream.getVideoTracks()[0].addEventListener('ended',()=>remove(id));await video.play();await new Promise(resolve=>setTimeout(resolve,150));
  const canvas=document.createElement('canvas');canvas.width=400;canvas.height=240;canvas.getContext('2d').drawImage(video,0,0,400,240);
  send({type:'shared',source:{id,name:name.slice(0,200),thumbnail:canvas.toDataURL('image/jpeg',.6),kind,audioScope:hasAudio?kind:'none'}});
  status.textContent='Shared source ready. Return to Workfolio, select it, and start recording.'+(hasAudio?'':' Shared without audio; microphone can still be recorded in Workfolio.');
 }catch(error){stream?.getTracks().forEach(t=>t.stop());status.textContent=error.message;}finally{choose.disabled=ws.readyState!==WebSocket.OPEN;}
};
ws.onmessage=async event=>{
 const message=JSON.parse(event.data);
 try{
  if(message.type==='connect'){
   const source=sources.get(message.sourceId);if(!source)throw new Error('The shared source has stopped. Share it again.');
   const peer=new RTCPeerConnection({iceServers:[]});peers.set(message.sessionId,{peer,sourceId:message.sourceId});for(const track of source.stream.getTracks())peer.addTrack(track,source.stream);
   await peer.setLocalDescription(await peer.createOffer());await ice(peer);send({type:'offer',sessionId:message.sessionId,sdp:peer.localDescription.sdp});
  }else if(message.type==='answer'){await peers.get(message.sessionId)?.peer.setRemoteDescription({type:'answer',sdp:message.sdp});}
  else if(message.type==='release'){peers.get(message.sessionId)?.peer.close();peers.delete(message.sessionId);remove(message.sourceId);status.textContent='Recording finished. Share another source whenever you are ready.';}
 }catch(error){send({type:'error',sessionId:message.sessionId,error:error.message});}
};
window.addEventListener('beforeunload',()=>{for(const source of sources.values())source.stream.getTracks().forEach(t=>t.stop());});
