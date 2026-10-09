import type {Job} from '../../../../shared/schema';

export const isCompletedTranscript=(job:Job|undefined):job is Job=>!!job&&!!job.cacheKey&&(job.state==='Completed'||job.action==='export'&&job.transcriptCompletedAt!==undefined);
