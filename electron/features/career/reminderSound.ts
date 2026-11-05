// Runs inside the isolated reminder window. Synthesizing the chime keeps it
// available offline without loading media or granting the popup network access.
export const reminderChimeScript = String.raw`
let reminderAudio;
function stopReminderChime(){
  const audio=reminderAudio;
  reminderAudio=undefined;
  if(audio&&audio.state!=='closed')void audio.close().catch(()=>{});
}
async function playReminderChime(){
  stopReminderChime();
  let audio;
  try{
    audio=new AudioContext();
    reminderAudio=audio;
    await audio.resume();
    if(reminderAudio!==audio)return;
    if(audio.state!=='running'){stopReminderChime();return;}
    const start=audio.currentTime+0.025;
    // A soft rising C-major arpeggio, with bell-like overtones and rounded edges.
    [523.251,659.255,783.991,1046.502].forEach((frequency,index)=>{
      const at=start+index*0.19;
      [1,2].forEach(partial=>{
        const tone=audio.createOscillator(), envelope=audio.createGain();
        tone.type='sine';
        tone.frequency.value=frequency*partial;
        envelope.gain.setValueAtTime(0,at);
        envelope.gain.linearRampToValueAtTime(partial===1?0.085:0.012,at+0.018);
        envelope.gain.exponentialRampToValueAtTime(0.0001,at+1.1);
        envelope.gain.linearRampToValueAtTime(0,at+1.2);
        tone.connect(envelope);envelope.connect(audio.destination);
        tone.start(at);tone.stop(at+1.22);
        if(index===3&&partial===2)tone.onended=()=>{
          if(reminderAudio===audio)stopReminderChime();
        };
      });
    });
  }catch{
    // Audio device problems must never prevent the reminder or prompt copying.
    if(reminderAudio===audio)stopReminderChime();
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopReminderChime();});
window.addEventListener('pagehide',stopReminderChime);
`;
