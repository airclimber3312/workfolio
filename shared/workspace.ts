import { z } from 'zod';
import {recordingFormats,supportsRecordingFormat} from './recordingFormats';
export const maxRecordingMinutes = 24 * 60;
export const captureOptions = z.object({name:z.string().trim().min(1).max(160),screen:z.boolean(),format:z.enum(recordingFormats).optional(),microphone:z.boolean(),stopAfterMinutes:z.number().int().min(1).max(maxRecordingMinutes).optional(),systemAudio:z.boolean(),sourceAudio:z.boolean().default(false),microphoneDeviceId:z.string().max(1024).optional(),sourceId:z.string().max(200).optional(),transcribe:z.boolean(),notes:z.boolean(),notesPrompt:z.string().max(4000).optional(),notePreset:z.string().uuid().or(z.literal('')).optional()}).refine(v=>v.screen||v.microphone||v.systemAudio||v.sourceAudio,'Select at least one recording source.').refine(v=>!v.transcribe||v.microphone||v.systemAudio||v.sourceAudio,'Live transcription needs an audio source.').refine(v=>!v.notes||v.transcribe,'AI notes require transcription.').refine(v=>!v.systemAudio||!v.sourceAudio,'Choose either system audio or tab/window audio, not both.').refine(v=>!v.format||supportsRecordingFormat(v.screen,v.format),'Choose a format supported by the recording type.');
export type CaptureOptions=z.infer<typeof captureOptions>;
export interface CaptureSource {id:string;name:string;thumbnail:string;kind:'screen'|'window'|'tab';audioScope?:'tab'|'window'|'none'}
export interface LiveSegment {start:number;end:number;text:string}
export interface LiveResult {segments:LiveSegment[];partial:string;provider:string}
export interface Recording {id:string;name:string;path:string;mediaDeleted?:boolean;liveExports?:string[];tags?:string[];createdAt:number;endedAt?:number;pausedAt?:number;pausedDuration?:number;status:'recording'|'completed'|'interrupted';options:CaptureOptions;segments:LiveSegment[];notes:string;notesPending?:boolean;error?:string;liveProvider?:string;warning?:string;renamePending?:boolean;managedPath?:string}
export type TranscriptDeletionOptions={deleteTranscript:boolean}&({deleteVideo:boolean;deleteAudio:boolean;deleteMedia?:never}|{deleteMedia:boolean;deleteVideo?:never;deleteAudio?:never});
export interface DeletionOptions {deleteMedia:boolean;deleteTranscript:boolean}
export interface NoteAsset {id:string;name:string;kind:'image'|'audio';url:string}
export interface ModelDownload {id:string;name:string;received:number;total?:number;unit?:'bytes'|'percent';status:'downloading'|'completed'|'interrupted'}
export type NoteAction='summary'|'tasks'|'decisions'|'followup'|'questions'|'custom';
export interface Note {id:string;title:string;body:string;tags?:string[];html?:string;markdown?:string;assets?:NoteAsset[];updatedAt:number;recordingId?:string;transcriptJobId?:string}
export interface WorkspaceAPI {
 mediaAvailability(kind:'job'|'recording'|'job-audio',id:string,audioPath?:string):Promise<{available:boolean;message:string}>;
 backupWorkspace(options?:{scope:"all"|"career"|"calendar";includeMedia?:boolean}):Promise<{path:string;missing:number}|null>;
 restoreWorkspace():Promise<boolean>;
 captureSources():Promise<CaptureSource[]>;
 openBrowserCapture(kind:'tab'|'window',audio:boolean):Promise<string>;
 requestBrowserCapture(sourceId:string,sessionId:string):Promise<void>;
 answerBrowserCapture(sessionId:string,sdp:string):Promise<void>;
 releaseBrowserCapture(sessionId:string):Promise<void>;
 prepareCapture(sourceId:string,systemAudio:boolean):Promise<void>;
 prepareSystemAudio():Promise<void>;
 openSoundSettings():Promise<void>;
 beginRecording(options:CaptureOptions):Promise<Recording>;
 appendRecording(id:string,bytes:Uint8Array):Promise<void>;
 liveTranscribe(id:string,samples:Float32Array):Promise<LiveResult>;
 haltLive(id:string,reason:string):Promise<void>;
 setRecordingPaused(id:string,paused:boolean):Promise<Recording>;
 finishRecording(id:string):Promise<Recording>;
 recordings():Promise<Recording[]>;
 openRecording(id:string):Promise<void>;
 openRecordingFolder(id?:string):Promise<void>;
 transcribeRecording(id:string,saveNote?:boolean,notePreset?:string):Promise<void>;
 renameRecording(id:string,name:string):Promise<Recording>;
 setRecordingTags(id:string,tags:string[]):Promise<string[]>;
 deleteRecording(id:string):Promise<void>;
 deleteRecordings(ids:string[],options:DeletionOptions):Promise<void>;
 exportLiveTranscript(id:string,format:'txt'|'srt'|'json'):Promise<string|null>;
 createTranscriptNote(jobId:string):Promise<Note>;
 noteSources():Promise<{id:string;title:string}[]>;
 noteModelStatus(model:string):Promise<{installed:boolean;message:string}>;
 prepareNoteModel(model:string):Promise<{installed:boolean;message:string}>;
 notes():Promise<Note[]>;
 saveNote(note:Note,inheritSourceTags?:boolean):Promise<Note>;
 deleteNote(id:string):Promise<void>;
 deleteNotes(ids:string[]):Promise<void>;
 deleteAllNotes():Promise<void>;
 attachNoteAssets(id:string):Promise<NoteAsset[]>;
 openNoteAsset(id:string):Promise<void>;
 noteProviders():Promise<{provider:string;configured:boolean}[]>;
 noteProviderBalance(provider:'poe'|'openrouter'):Promise<number|null>;
 saveNoteProvider(value:{provider:string;key?:string;remove?:boolean}):Promise<{provider:string;configured:boolean}[]>;
 noteProviderModels(provider:string):Promise<string[]>;
 assistNote(input:{text:string;titled?:boolean;recordingId?:string;transcriptJobId?:string;action:NoteAction;instruction:string;model:string;device:string}):Promise<{text:string;provider:string}>;
}
