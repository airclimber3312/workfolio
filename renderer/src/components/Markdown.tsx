import DOMPurify from 'dompurify';
import {marked} from 'marked';
import '../notes.css';
export function Markdown({text}:{text:string}){return <div className="rich-note-body markdown-content" dangerouslySetInnerHTML={{__html:DOMPurify.sanitize(marked.parse(text,{async:false}) as string)}}/>;}
