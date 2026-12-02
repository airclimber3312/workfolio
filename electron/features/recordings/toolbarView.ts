export const recordingToolbarHTML=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>
:root{color-scheme:light;--surface:#f9f9ff;--ink:#35324b;--line:#8179aa30;--accent:#7055df;--hover:#ebe5ff;--shadow:#28204730}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--surface:#242536;--ink:#edebfc;--line:#c8baff30;--accent:#b09aff;--hover:#443961;--shadow:#0007}}
*{box-sizing:border-box}body{margin:0;padding:4px;background:transparent;overflow:hidden;font-family:system-ui;color:var(--ink)}
.capsule{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:4px 7px;height:38px;border:1px solid var(--line);border-radius:12px;background:var(--surface);box-shadow:0 2px 5px var(--shadow);-webkit-app-region:drag}
.grip{width:6px;opacity:.35;flex-shrink:0}button{-webkit-app-region:no-drag;display:grid;place-items:center;width:28px;height:28px;padding:0;border-radius:8px;border:0;background:transparent;color:var(--ink);cursor:pointer;transition:background .18s,color .18s,transform .18s}
button[hidden]{display:none}button:hover{background:var(--hover);color:var(--accent)}button:active{transform:scale(.92)}button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}button:disabled{opacity:.35;cursor:default}svg{width:14px;height:14px;fill:currentColor}#pause{color:var(--accent)}#mic[data-muted=true],#stop{color:#df6275}#stop:hover{background:#df627518}
@media(prefers-reduced-motion:reduce){button{transition:none}}
</style><div class="capsule"><svg class="grip" viewBox="0 0 6 18" aria-hidden="true"><circle cx="3" cy="4" r="1"/><circle cx="3" cy="9" r="1"/><circle cx="3" cy="14" r="1"/></svg><button id="pause" aria-label="Pause" title="Pause recording"><svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zm8 0h4v16h-4z"/></svg></button><button id="mic" aria-label="Mute microphone" hidden><svg viewBox="0 0 24 24" style="fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3"/><path id="mic-slash" d="m2 2 20 20" visibility="hidden"/></svg></button><button id="stop" aria-label="Stop" title="Stop recording"><svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="3"/></svg></button><button aria-label="Open Workfolio" title="Open main window" onclick="recordingControls.action('','open')"><svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M3 4h18v16H3zM3 9h18M8 9v11"/></svg></button></div><script>
let row;
const pause=document.getElementById('pause');
const stop=document.getElementById('stop');
const mic=document.getElementById('mic');
recordingControls.onRows(rows=>{
 row=rows[0];
 if(!row)return;
 const pauseLabel=row.paused?'Resume':'Pause';
 pause.setAttribute('aria-label',pauseLabel);
 pause.title=pauseLabel+' '+row.name;
 pause.disabled=row.busy;
 pause.innerHTML=row.paused
  ?'<svg viewBox="0 0 24 24"><path d="m7 4 14 8-14 8z"/></svg>'
  :'<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zm8 0h4v16h-4z"/></svg>';
 stop.disabled=row.busy;
 stop.title='Stop '+row.name;
 mic.hidden=row.microphoneMuted===undefined;
 mic.disabled=row.busy;
 const muted=row.microphoneMuted===true;
 mic.dataset.muted=String(muted);
 mic.title=muted?'Unmute microphone':'Mute microphone';
 mic.setAttribute('aria-label',mic.title);
 document.getElementById('mic-slash').setAttribute('visibility',muted?'visible':'hidden');
});
pause.onclick=()=>{if(row)recordingControls.action(row.id,row.paused?'resume':'pause');};
stop.onclick=()=>{if(row)recordingControls.action(row.id,'stop');};
mic.onclick=()=>{if(row&&row.microphoneMuted!==undefined)recordingControls.action(row.id,row.microphoneMuted?'unmute':'mute');};
</script>`;
