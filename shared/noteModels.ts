import {z} from 'zod';
export const noteModelIds=['qwen-1.5b','qwen-0.5b','ollama:llama3.2:1b','ollama:llama3.2:3b','ollama:llama3.1:8b','ollama:llama4:scout','ollama:deepseek-r1:1.5b','ollama:deepseek-r1:7b','ollama:phi3:mini','ollama:phi4-mini','ollama:phi4:14b'] as const;
export const noteModelSchema=z.union([z.enum(noteModelIds),z.string().regex(/^(poe|openai|openrouter|claude):[^\s]{1,200}$/)]);
const legacyNoteModels=noteModelIds.map((id,index)=>({id,label:['Qwen 2.5 1.5B (built in)','Qwen 2.5 0.5B (built in, lighter)','Llama 3.2 1B','Llama 3.2 3B','Llama 3.1 8B','Llama 4 Scout (67 GB, advanced)','DeepSeek R1 distilled 1.5B','DeepSeek R1 distilled 7B','Phi-3 Mini','Phi-4 Mini','Phi-4 14B (larger)'][index]}));
export const noteActions=[{id:'summary',label:'Meeting minutes'},{id:'tasks',label:'Action items'},{id:'decisions',label:'Decisions & open questions'},{id:'followup',label:'Follow-up email draft'},{id:'questions',label:'Ask about this meeting'},{id:'custom',label:'Custom instruction'}] as const;

export const noteModels=legacyNoteModels.filter(model=>['ollama:phi4-mini','ollama:phi4:14b'].includes(model.id));
