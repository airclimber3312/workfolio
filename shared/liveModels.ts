const legacyLiveModels = [
  {id:'zipformer-en', label:'Zipformer English', hint:'Stateful streaming · CPU / CUDA', cpuOnly:false},
  {id:'zipformer-en-small', label:'Zipformer English · lightweight 20M', hint:'Stateful streaming · CPU / CUDA', cpuOnly:false},
  {id:'zipformer-zh-en', label:'Zipformer Chinese + English', hint:'Stateful streaming · CPU / CUDA', cpuOnly:false},
  {id:'moonshine-tiny', label:'Moonshine Tiny Streaming', hint:'English · optimized Windows CPU runtime · smallest download', cpuOnly:true},
  {id:'moonshine-small', label:'Moonshine Small Streaming', hint:'English · optimized Windows CPU runtime · balanced accuracy', cpuOnly:true},
  {id:'moonshine-medium', label:'Moonshine Medium Streaming', hint:'English · optimized Windows CPU runtime · higher accuracy', cpuOnly:true},
  {id:'nemotron-streaming', label:'NVIDIA Nemotron Streaming · 0.6B INT8', hint:'English · cache-aware streaming · 560ms chunks · CPU / CUDA', cpuOnly:false},
  {id:'nemotron-3.5', label:'NVIDIA Nemotron 3.5 Streaming · 0.6B INT8', hint:'Multilingual · cache-aware streaming · 560ms chunks · CPU / CUDA', cpuOnly:false},
  {id:'parakeet-unified', label:'NVIDIA Parakeet Unified · 0.6B INT8', hint:'English · stateful streaming · 560ms chunks · CPU / CUDA', cpuOnly:false},
  {id:'parakeet-tdt', label:'NVIDIA Parakeet TDT · 0.6B v3 INT8', hint:'25 languages · phrase captions after a pause, up to 15s · CPU / CUDA; not stateful streaming', cpuOnly:false},
  {id:'sensevoice-small', label:'SenseVoice Small · INT8 phrase captions', hint:'Chinese, English, Japanese, Korean, Cantonese · after a pause, up to 15s · CPU / CUDA; not stateful streaming', cpuOnly:false},
  {id:'qwen3-asr', label:'Qwen3-ASR · 0.6B INT8 phrase captions', hint:'Multilingual · after a pause, up to 15s · CPU / CUDA; not stateful streaming', cpuOnly:false},
  {id:'whisper-turbo', label:'Whisper Large V3 Turbo · phrase captions', hint:'Multilingual · after a pause, up to 15s · CPU / CUDA; not stateful streaming', cpuOnly:false},
] as const;
export const liveModelIds = legacyLiveModels.map(model=>model.id) as [typeof legacyLiveModels[number]['id'], ...typeof legacyLiveModels[number]['id'][]];
export const liveModels=legacyLiveModels.filter(model=>model.id==='nemotron-streaming');
export const liveModelInfo = (id:string)=>liveModels.find(model=>model.id===id)||liveModels[0];
