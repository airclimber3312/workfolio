import {it,expect} from 'vitest';
import {SessionDrafts} from '../../renderer/src/features/notes/sessionDrafts';
it('keeps independent drafts and generation state across view subscriptions until explicitly discarded',()=>{
 const store=new SessionDrafts();let updates=0;
 const unsubscribe=store.subscribe(()=>updates++);
 store.update('note:one',{draft:{text:'First draft',provider:'cpu'}});
 unsubscribe();store.update('transcript:two',{busy:true});
 expect(store.get('note:one').draft?.text).toBe('First draft');
 expect(store.get('transcript:two').busy).toBe(true);
 store.update('transcript:two',{draft:{text:'Second draft',provider:'gpu'},busy:false});
 expect(store.get('note:one').draft?.text).toBe('First draft');
 store.update('note:one',{draft:undefined});
 expect(store.get('note:one').draft).toBeUndefined();expect(store.get('transcript:two').draft?.text).toBe('Second draft');expect(updates).toBe(1);
});
