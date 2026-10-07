import {describe,it,expect} from 'vitest';
import {accountConfigurationSchema,connectAccountSchema,accountSettingsSchema} from '../shared/accounts';
import {meetingLink} from '../shared/domain';
describe('Accounts trust boundary',()=>{
 it('accepts editable public IDs and only known configuration fields',()=>{
  expect(accountConfigurationSchema.parse({googleClientId:' example.apps.googleusercontent.com ',microsoftClientId:' public-id '})).toEqual({googleClientId:'example.apps.googleusercontent.com',microsoftClientId:'public-id'});
  expect(accountConfigurationSchema.safeParse({googleClientId:'x',access_token:'secret'}).success).toBe(false);
  expect(accountConfigurationSchema.safeParse({googleClientId:'x'.repeat(1001)}).success).toBe(false);
 });
 it('restricts providers and sync intervals while permitting unassigned profiles',()=>{
  expect(connectAccountSchema.safeParse({provider:'google'}).success).toBe(true);
  expect(connectAccountSchema.safeParse({provider:'custom',url:'http://evil'}).success).toBe(false);
  expect(connectAccountSchema.safeParse({provider:'yahoo',email:'invalid'}).success).toBe(false);
  const value={id:'00000000-0000-4000-8000-000000000001',displayName:'Work',profileId:null};
  for(const syncInterval of [0,1,5,15,30])expect(accountSettingsSchema.safeParse({...value,syncInterval}).success).toBe(true);
  for(const syncInterval of [-1,2,60])expect(accountSettingsSchema.safeParse({...value,syncInterval}).success).toBe(false);
 });
 it('detects supported meeting hosts without accepting lookalike domains',()=>{
  expect(meetingLink('Join https://meet.google.com/abc-defg-hij.')).toMatchObject({provider:'Google Meet',url:'https://meet.google.com/abc-defg-hij'});
  expect(meetingLink('https://company.zoom.us/j/123')).toMatchObject({provider:'Zoom'});
  expect(meetingLink('https://teams.microsoft.com.evil.com/join')).toEqual({url:'',provider:'Unknown'});
 });
});
