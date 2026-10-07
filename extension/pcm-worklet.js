class WorkfolioPCM extends AudioWorkletProcessor{
 constructor(){super();this.ratio=sampleRate/16000;this.remaining=this.ratio;this.sum=0;this.samples=[];}
 process(inputs,outputs){const channels=inputs[0];if(!channels?.length)return true;for(let i=0;i<channels[0].length;i++){let sample=0;for(const channel of channels)sample+=channel[i]||0;sample/=channels.length;let available=1;while(available>1e-8){const amount=Math.min(available,this.remaining);this.sum+=sample*amount;this.remaining-=amount;available-=amount;if(this.remaining<1e-8){this.samples.push(Math.max(-32768,Math.min(32767,Math.round(this.sum/this.ratio*32767))));this.sum=0;this.remaining=this.ratio;if(this.samples.length===1600){const pcm=new Int16Array(this.samples);this.port.postMessage(pcm.buffer,[pcm.buffer]);this.samples=[];}}}}return true;}
}
registerProcessor('workfolio-pcm',WorkfolioPCM);
