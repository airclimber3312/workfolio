import {audioRecordingFormats, videoRecordingFormats, type RecordingFormat} from '../../../../shared/recordingFormats';
import {Field} from '../../components/Controls';

export function RecordingFormatPicker({screen,value,onChange,label}: {screen:boolean;value:RecordingFormat;onChange:(value:RecordingFormat)=>void;label?:string}) {
  return <Field label={label || (screen ? 'Video file format' : 'Audio file format')}><select aria-label={label || (screen ? 'Video file format' : 'Audio file format')} value={value} onChange={event=>onChange(event.target.value as RecordingFormat)}>{(screen ? videoRecordingFormats : audioRecordingFormats).map(format=><option key={format} value={format}>{format.toUpperCase()}</option>)}</select><small>{value==='webm' ? 'Saved directly as WebM.' : 'Converted locally after stopping. Keep the app open until saving finishes.'}</small></Field>;
}
