import {it,expect} from 'vitest';
import {completedActionNotice} from '../../electron/features/notifications/actions';
it('keeps preparatory settings saves and capture preparation silent',()=>{
 expect(completedActionNotice('settings:save',[],{})).toBeUndefined();
 expect(completedActionNotice('recording:begin',[],{})).toBeUndefined();
});
it('acknowledges settings export only for a confirmed result and stays silent on cancellation',()=>{
 expect(completedActionNotice('settings:file',['export'],null)).toBeUndefined();
 expect(completedActionNotice('settings:file',['export'],{})).toEqual({message:'Settings exported.',kind:'success'});
 expect(completedActionNotice('files:select',[],[])).toBeUndefined();
 expect(completedActionNotice('models:remove',[],null)).toBeUndefined();
});
it('describes accepted asynchronous work as queued or requested, not completed',()=>{
 expect(completedActionNotice('jobs:action',['id','export'],undefined)).toEqual({message:'Export queued.',kind:'info'});
 expect(completedActionNotice('jobs:action',['id','cancel'],undefined)?.message).toBe('Cancellation requested.');
});
