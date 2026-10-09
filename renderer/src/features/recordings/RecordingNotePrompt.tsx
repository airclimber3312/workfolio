export function RecordingNotePrompt({value,onChange}:{value:string;onChange:(value:string)=>void}){
 return <details className="assistant-advanced recording-note-prompt"><summary>Custom meeting prompt</summary><textarea aria-label="Recording AI custom prompt" maxLength={4000} placeholder="Optional: focus on decisions, owners, next steps, or a preferred format..." value={value} onChange={event=>onChange(event.target.value)}/></details>;
}
