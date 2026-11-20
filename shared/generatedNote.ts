export const noteTitleInstruction='Start with one Markdown H1 heading containing a short, specific note title based on the source. Then write the note body.';

export function parseGeneratedNote(text:string,fallbackTitle:string) {
  const clean=text.trim();
  const heading=/^#{1,6}\s+([^\r\n]+)(?:\r?\n|$)/.exec(clean);
  const title=(heading?.[1].replace(/[\x60*_#]/g,'').trim()||fallbackTitle).slice(0,200);
  const body=heading?clean.slice(heading[0].length).trim()||clean:clean;
  return {title,body};
}
