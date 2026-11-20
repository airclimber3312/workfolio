export const defaultServiceAccountKey='google-service-account';
export const serviceAccountPrefix=defaultServiceAccountKey+':';
export const serviceAccountKey=(email?:string)=>email?serviceAccountPrefix+email:defaultServiceAccountKey;
