export type ModelCategory='transcription'|'live'|'notes'|'diarization'|'support';
export interface LibraryModel {id:string;name:string;category:ModelCategory;installed:boolean;detail?:string;manual?:boolean}
export const modelKey=(category:ModelCategory,name:string)=>`${category}:${name}`;
