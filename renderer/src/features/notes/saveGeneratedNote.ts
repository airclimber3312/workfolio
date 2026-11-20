import {parseGeneratedNote} from '../../../../shared/generatedNote';
import type {Note} from '../../../../shared/workspace';

export function saveGeneratedNote(text:string,fallbackTitle:string,source:{recordingId?:string;transcriptJobId?:string},existing?:Note,sourceNoteTags?:string[]) {
  const {title,body}=parseGeneratedNote(text,fallbackTitle);
  return window.desktop.saveNote({...existing,...source,tags:sourceNoteTags??existing?.tags,id:existing?.id??crypto.randomUUID(),title,body,html:undefined,markdown:body,updatedAt:Date.now()},true);
}
