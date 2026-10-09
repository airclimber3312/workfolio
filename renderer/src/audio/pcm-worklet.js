class PCMProcessor extends AudioWorkletProcessor {
 constructor(){
  super();this.buffer=new Float32Array(4096);this.offset=0;this.paused=false;
  this.port.onmessage=e=>{
   if(e.data==='pause'||e.data==='flush'){
    if(this.offset){this.port.postMessage(this.buffer.slice(0,this.offset));this.offset=0;}
    if(e.data==='pause')this.paused=true;
    this.port.postMessage('flushed');
   }else if(e.data==='resume')this.paused=false;
  };
 }
 process(inputs){if(this.paused)return true;const channels=inputs[0];if(!channels?.length)return true;for(let i=0;i<channels[0].length;i++){let value=0;for(const channel of channels)value+=channel[i]||0;this.buffer[this.offset++]=value/channels.length;if(this.offset===4096){this.port.postMessage(this.buffer);this.buffer=new Float32Array(4096);this.offset=0;}}return true;}
}
registerProcessor('pcm-stream',PCMProcessor);
