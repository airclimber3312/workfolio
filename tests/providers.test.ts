import {describe,it,expect,vi,afterEach} from 'vitest';
vi.mock('electron',()=>({shell:{openExternal:vi.fn()}}));
import {eventRow} from '../electron/providers/common';
import {jsonRequest,request} from '../electron/providers/oauth';
import {GoogleAdapter} from '../electron/providers/google';
import type {Account} from '../shared/domain';
const account={id:'00000000-0000-4000-8000-000000000001',email:'fixture@example.com',provider:'google'} as Account;
afterEach(()=>vi.unstubAllGlobals());
describe('provider normalization and transport',()=>{
 it('maps Google and Graph events to the shared model with detected meeting links',()=>{
  const calendar={id:'calendar-fixture'};
  const google=eventRow(account,calendar,{id:'event-1',summary:'Interview',start:{dateTime:'2026-10-07T10:00:00-07:00'},end:{dateTime:'2026-10-07T11:00:00-07:00'},description:'Join https://meet.google.com/abc-defg-hij',attendees:[{email:'guest@example.com'}]},'google');
  const graph=eventRow(account,calendar,{id:'event-2',subject:'Interview',start:{dateTime:'2026-10-07T17:00:00',timeZone:'UTC'},end:{dateTime:'2026-10-07T18:00:00',timeZone:'UTC'},onlineMeeting:{joinUrl:'https://teams.microsoft.com/l/meetup-join/abc'},attendees:[{emailAddress:{address:'guest@example.com'}}]},'microsoft');
  expect(google.startTime).toBe(graph.startTime);expect(google.meetingProvider).toBe('Google Meet');expect(graph.meetingProvider).toBe('Microsoft Teams');expect(graph.attendees).toEqual(google.attendees);
 });
 it('accepts empty successful send responses and refuses untrusted endpoints',async()=>{
  const fetch=vi.fn().mockResolvedValue(new Response(null,{status:202}));vi.stubGlobal('fetch',fetch);
  expect(await jsonRequest('https://graph.microsoft.com/v1.0/me/sendMail','token',{method:'POST'})).toBe(null);
  await expect(request('http://graph.microsoft.com/v1.0')).rejects.toThrow('Untrusted');
  await expect(request('https://graph.microsoft.com.evil.com/v1.0')).rejects.toThrow('Untrusted');
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('never retries uncertain send outcomes',async()=>{
  const fetch=vi.fn().mockResolvedValue(new Response(null,{status:503}));vi.stubGlobal('fetch',fetch);
  await expect(jsonRequest('https://graph.microsoft.com/v1.0/me/sendMail','token',{method:'POST'})).rejects.toThrow('503');
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('normalizes Gmail MIME bodies, flags, and attachment references',async()=>{
  const saved:any[]=[];const repo={save:vi.fn(async(entity,value)=>{saved.push({entity,value});return value;})} as any;
  const adapter=new GoogleAdapter(repo,account,'token');
  await adapter.storeMail({id:'message-1',threadId:'thread-1',internalDate:1791392400000,labelIds:['INBOX','UNREAD','STARRED'],snippet:'fixture',payload:{headers:[{name:'From',value:'Recruiter <recruiter@example.com>'},{name:'To',value:'fixture@example.com'},{name:'Subject',value:'Interview'}],parts:[{mimeType:'text/plain',body:{data:Buffer.from('Interview details').toString('base64url')}},{mimeType:'application/pdf',filename:'details.pdf',partId:'2',body:{attachmentId:'a1',size:1024}}]}});
  expect(saved.find(s=>s.entity==='emails').value).toMatchObject({folder:'inbox',isRead:false,isStarred:true,bodyText:'Interview details',hasAttachments:true});
  expect(saved.find(s=>s.entity==='attachments').value).toMatchObject({providerAttachmentId:'a1',filename:'details.pdf',size:1024});
 });
});
