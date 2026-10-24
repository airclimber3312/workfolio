import {GoogleAuth} from 'google-auth-library';
import {z} from 'zod';
import {createPrivateKey} from 'node:crypto';
export const serviceAccountSchema=z.object({type:z.literal('service_account'),client_email:z.string().email().endsWith('.iam.gserviceaccount.com'),private_key:z.string().min(100).max(20000),project_id:z.string().optional(),private_key_id:z.string().optional()});
export function serviceCredentials(value:unknown){const parsed=serviceAccountSchema.parse(value);try{const key=createPrivateKey(parsed.private_key);if(key.asymmetricKeyType!=='rsa')throw new Error();}catch{throw new Error('The service account JSON does not contain a valid RSA private key.');}return parsed;}
export async function serviceAccessToken(raw:string){const credentials=serviceCredentials(JSON.parse(raw));const auth=new GoogleAuth({credentials,scopes:['https://www.googleapis.com/auth/spreadsheets','https://www.googleapis.com/auth/drive']});const token=await auth.getAccessToken();if(!token)throw new Error('Google did not return a service-account access token.');return token;}
