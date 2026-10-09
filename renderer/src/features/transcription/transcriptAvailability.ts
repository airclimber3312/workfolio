import type {Job} from '../../../../shared/schema';

export const isCompletedTranscript=(job:Job|undefined):job is Job=>!!job&&job.state==='Completed'&&!!job.cacheKey;
