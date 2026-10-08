import {z} from 'zod';
import {CommunicationsStore} from './store';
export const profileId=z.union([z.literal('default'),z.string().uuid()]);
export class ProfileAccountService {
 constructor(private store:CommunicationsStore,private changed:()=>void){}
 list(){return this.store.profiles();}
 create(name:unknown){const p=this.store.createProfile(z.string().trim().min(1).max(100).parse(name));this.changed();return p;}
 associate(accountId:string,id:string,linked:boolean){if(!this.store.account(accountId))throw new Error('Account not found.');if(!this.store.profiles().some(p=>p.id===id))throw new Error('Profile not found.');this.store.associate(accountId,id,linked);this.changed();}
}
