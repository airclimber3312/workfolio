export const videoRecordingFormats = ['webm', 'mp4', 'mkv'] as const;
export const audioRecordingFormats = ['webm', 'mp3', 'm4a', 'wav', 'flac'] as const;
export type AudioRecordingFormat = typeof audioRecordingFormats[number];
export const recordingFormats = ['webm', 'mp4', 'mkv', 'mp3', 'm4a', 'wav', 'flac'] as const;
export type RecordingFormat = typeof recordingFormats[number];
export function supportsRecordingFormat(screen: boolean, format: RecordingFormat): boolean {
  return (screen ? videoRecordingFormats : audioRecordingFormats).some(value => value === format);
}
