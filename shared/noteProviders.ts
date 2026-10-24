export const noteProviders=['local','poe','openai','openrouter','claude'] as const;
export type NoteProvider=typeof noteProviders[number];
export const cloudNoteModel=(value:string)=>/^(poe|openai|openrouter|claude):[^\s]{1,200}$/.test(value);
export const noteProvider=(value:string):NoteProvider=>cloudNoteModel(value)?value.split(':')[0] as NoteProvider:'local';
