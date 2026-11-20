import { z } from 'zod';
import {noteModelSchema} from './noteModels';
import {liveModelIds} from './liveModels';
import {audioRecordingFormats, videoRecordingFormats} from './recordingFormats';
export const formats = ['txt', 'json', 'srt', 'vtt', 'tsv', 'csv'] as const;
export const columns = ['start', 'end', 'speaker', 'speakerName', 'text', 'confidence', 'language'] as const;
const nullableCount = z.number().int().min(1).max(100).nullable();
export const atsModelSchema = noteModelSchema.refine(model=>!model.startsWith('qwen-')).or(z.literal(''));
export const settingsSchema = z.object({
  workspaceVersion: z.number().int().default(2),
  model: z.string().min(1).max(200).default('large-v3'),
  device: z.enum(['auto', 'cuda', 'cpu']).default('auto'),
  computeType: z.enum(['auto', 'float16', 'float32', 'int8', 'int8_float16', 'int8_float32', 'int8_bfloat16', 'int16', 'bfloat16']).default('auto'),
  language: z.string().max(10).nullable().default(null),
  batchSize: z.number().int().min(1).max(128).default(8),
  beamSize: z.number().int().min(1).max(20).default(5),
  temperature: z.number().min(0).max(1).default(0),
  vadMethod: z.enum(['silero', 'pyannote']).default('silero'),
  vadOnset: z.number().min(0).max(1).default(0.5),
  vadOffset: z.number().min(0).max(1).default(0.363),
  chunkSize: z.number().int().min(5).max(60).default(30),
  initialPrompt: z.string().max(10000).default(''),
  align: z.boolean().default(true), wordTimestamps: z.boolean().default(true),
  diarize: z.boolean().default(false),
  minSpeakers: nullableCount.default(null), maxSpeakers: nullableCount.default(null), exactSpeakers: nullableCount.default(null),
  diarizationModel: z.string().regex(/^[\w.-]+\/[\w.-]+$/).default('pyannote/speaker-diarization-community-1'),
  outputDirectory: z.string().max(32768).default(''),
  exportAfterTranscription: z.boolean().default(false),
  outputFormats: z.array(z.enum(formats)).max(6).default(['txt', 'srt']),
  overwrite: z.boolean().default(false), keepIntermediate: z.boolean().default(true),
  namingTemplate: z.string().min(1).max(160).default('{filename}_transcript'),
  txt: z.object({ timestamps: z.boolean().default(true), speakers: z.boolean().default(true), merge: z.boolean().default(false), style: z.enum(['timestamped', 'conversation']).default('timestamped'), precision: z.number().int().min(0).max(3).default(3) }).default({}),
  subtitles: z.object({ speakers: z.boolean().default(true), maxChars: z.number().int().min(10).max(120).default(42), maxDuration: z.number().min(1).max(30).default(7), behavior: z.enum(['split', 'preserve', 'merge']).default('split'), precision: z.number().int().min(0).max(3).default(3) }).default({}),
  json: z.object({ words: z.boolean().default(true), rawSpeakers: z.boolean().default(true), names: z.boolean().default(true), confidence: z.boolean().default(true), model: z.boolean().default(true), language: z.boolean().default(true), settings: z.boolean().default(true) }).default({}),
  columns: z.array(z.enum(columns)).min(1).default(['start', 'end', 'speakerName', 'text']),
  recordingDirectory: z.string().max(32768).default(''),
  recordingAudioFormat: z.enum(audioRecordingFormats).default('webm'),
  recordingVideoFormat: z.enum(videoRecordingFormats).default('webm'),
  recordMicrophone: z.boolean().default(true),
  // Retained for settings-file compatibility; recording setup derives defaults from capture kind.
  recordSystemAudio: z.boolean().default(true),
  recordSourceAudio: z.boolean().default(true),
  recordMicrophoneDeviceId: z.string().max(1024).default(''),
  recordScreen: z.boolean().default(true),
  recordingLiveCaptions: z.boolean().default(true),
  liveModel: z.enum(liveModelIds).default('nemotron-streaming'),
  liveDevice: z.enum(['auto', 'cpu', 'cuda']).default('auto'),
  autoNotes: z.boolean().default(true),
  notesModel: noteModelSchema.default('ollama:phi4-mini'),
  atsModel: atsModelSchema.default(''),
  notesDevice: z.enum(['auto','cpu','cuda']).default('auto'),
  notePrompts: z.array(z.object({id: z.string().uuid(), name: z.string().trim().min(1).max(80), instruction: z.string().trim().min(1).max(4000)})).max(40).default([]),
  recordingNotePreset: z.string().uuid().or(z.literal('')).default(''),
  recordingNotesPrompt: z.string().max(4000).default(''),
  closeBehavior: z.enum(['tray','quit']).default('tray'),
  floatingRecordingToolbar: z.boolean().default(true),
  theme: z.enum(['dark', 'light', 'system']).default('light'),
  fullscreenCaptions: z.boolean().default(true),
  captionPosition: z.enum(['top','bottom']).default('bottom'),
  captionFontSize: z.number().int().min(14).max(32).default(20),
  transcriptView: z.enum(['cards', 'conversation', 'flow']).default('flow'),
  concurrency: z.number().int().min(1).max(4).default(1),
  ffmpegPath: z.string().max(32768).default(''),
  pythonPath: z.string().max(32768).default(''),
  canaryPythonPath: z.string().max(32768).default(''),
  logAiResponses: z.boolean().default(false),
  debug: z.boolean().default(false)
}).superRefine((s, ctx) => {
  if(s.exportAfterTranscription&&!s.outputFormats.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:'Choose at least one format when file export is enabled.',path:['outputFormats']});
  if (s.minSpeakers && s.maxSpeakers && s.minSpeakers > s.maxSpeakers) ctx.addIssue({code: z.ZodIssueCode.custom, message: 'Minimum speakers cannot exceed maximum speakers', path: ['minSpeakers']});
  if (s.wordTimestamps && !s.align) ctx.addIssue({code: z.ZodIssueCode.custom, message: 'Word timestamps require alignment', path: ['align']});
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaults: Settings = settingsSchema.parse({});
export const segmentSchema = z.object({ start: z.number().finite().min(0), end: z.number().finite().min(0), text: z.string().max(100000), speaker: z.string().max(100).optional(), words: z.array(z.record(z.unknown())).optional(), confidence: z.number().optional(), avg_logprob: z.number().optional() }).passthrough().refine(s => s.end >= s.start, 'End precedes start');
export const transcriptSchema = z.object({ file: z.string(), duration: z.number(), language: z.string().nullable(), model: z.string(), runtime: z.preprocess(value => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0 ? undefined : value, z.object({device:z.string(),computeType:z.string()}).optional()), segments: z.array(segmentSchema).max(500000), speakers: z.record(z.string().max(200)), settings: z.record(z.unknown()).optional() });
export type Transcript = z.infer<typeof transcriptSchema>;
export interface MediaFile { path: string; name: string; size: number; duration: number; mediaType: string; audioCodec: string; videoCodec?: string; resolution?: string }
export type JobState = 'Queued' | 'Preparing' | 'Transcribing' | 'Aligning' | 'Diarizing' | 'Exporting' | 'Completed' | 'Failed' | 'Cancelled';
export interface Job { audioFiles?: MediaFile[]; title?: string; mediaDeleted?: boolean; tags?: string[]; id: string; media: MediaFile; settings: Settings; state: JobState; progress: number; stage: string; message: string; createdAt: number; startedAt?: number; endedAt?: number; transcriptCompletedAt?: number; outputs: string[]; cacheKey?: string; cacheOwnerId?: string; cacheInputIdentity?: string; error?: string; action?: 'start' | 'retryDiarization' | 'export'; noteAfterTranscription?: {action: 'summary' | 'custom'; instruction: string; recordingId?: string; recordingTitle?: string}; }
export interface LogEntry { time: number; level: 'normal' | 'debug' | 'error'; message: string; jobId?: string; source?: string }
export interface BackendEvent { type: string; jobId?: string; requestId?: string; stage?: string; progress?: number; message?: string; data?: unknown; outputs?: string[]; cacheKey?: string; error?: string; details?: string }
export interface ModelInfo { name: string; cached: boolean; size: number; path: string; approximateSize: string; lastUsed?: number }
export interface SystemInfo { nvidiaDetected?:boolean; nvidiaDriver?:string; cudaRuntimes?:{torch:boolean;transcription:boolean;live:boolean}; python: string; ffmpeg: {path: string | null; version?: string}; packages: Record<string, {version: string | null; working: boolean; error?: string}>; cuda: boolean; cudaVersion?: string; gpu?: {name: string; total: number; free: number}; computeTypes: Record<string, string[]>; models: string[]; languages: Record<string, string>; fixes: string[] }
