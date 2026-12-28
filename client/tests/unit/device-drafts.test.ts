import "./mock-conversation-cache";
import { expect, mock, test } from 'bun:test';
mock.module('nsh', () => ({signal<T>(value:T){return Object.assign(()=>value, {
  set(next:T){value=next;}, update(fn:(v:T)=>T){value=fn(value);},
});}}));
const {createSessions} = await import('../../shared/sessions');

test('switching devices isolates drafts, quotes and model choices even with identical session ids',()=>{
  const chat = createSessions({snapshot:{sessions:[],workspaces:[]},request:()=>({...chat.transcript(),sessionId:'42'})} as never,()=>({} as never),()=>({connected:true} as never));
  chat.switchOwner('A');
  chat.selectSession('42');
  chat.draft.set('alpha');
  chat.quotedText.set('private');
  chat.chooseSetup({preset:'a'});
  chat.switchOwner('B');
  expect(chat.activeSessionId()).toBeNull();
  chat.selectSession('42');
  expect(chat.draft()).toBe('');
  expect(chat.quotedText()).toBeNull();
  expect(chat.draftSetup()).toEqual({});
  chat.draft.set('beta');
  chat.switchOwner('A');
  chat.selectSession('42');
  expect(chat.draft()).toBe('alpha');
  expect(chat.quotedText()).toBe('private');
  expect(chat.draftSetup().preset).toBe('a');
});
