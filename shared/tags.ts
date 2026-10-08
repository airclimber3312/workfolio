import {z} from 'zod';

export const tagsSchema=z.array(z.string().trim().min(1).max(48).regex(/^[\p{L}\p{N}_-]+$/u,'Use letters, numbers, hyphens or underscores in tags.')).max(30).transform(tags=>[...new Set(tags.map(tag=>tag.toLocaleLowerCase()))]);

/** Plain words search all metadata; #tag and tag:tag match a whole tag. */
export function matchesTaggedSearch(query:string,fields:(string|undefined)[],tags:string[]=[]){
 const normalized=tags.map(tag=>tag.toLocaleLowerCase());
 const text=[...fields,...normalized].join(' ').toLocaleLowerCase();
 return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(term=>{
  const tag=term.startsWith('#')?term.slice(1):term.startsWith('tag:')?term.slice(4):undefined;
  return tag===undefined?text.includes(term):normalized.includes(tag);
 });
}
