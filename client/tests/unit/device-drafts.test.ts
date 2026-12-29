import "./mock-conversation-cache";
import { expect, mock, test } from 'bun:test';
mock.module('nsh', () => ({signal<T>(value:T){return Object.assign(()=>value, {
  set(next:T){value=next;}, update(fn:(v:T)=>T){value=fn(value);},
});}}));
const {createSessions} = await import('../../shared/sessions');

test('a prefilled chat keeps workspace drafts and stays local until send', () => {
  const chat = createSessions({ snapshot: { sessions: [], workspaces: [] } } as never,
    () => ({} as never), () => ({ connected: true } as never));
  chat.switchOwner('A');
  chat.newDraft('/work', 'workspace');
  chat.draft.set('unfinished message');
  chat.quotedText.set('a quote');
  chat.startTemplate('/skill-creator ');
  expect(chat.activeSessionId()).toBeNull();
  expect(chat.transcript().cwd).toBe('/work');
  expect(chat.draft()).toBe('/skill-creator ');
  expect(chat.quotedText()).toBeNull();
  chat.draft.set('/skill-creator edited');
  chat.newDraft('/work', 'workspace');
  expect(chat.draft()).toBe('unfinished message');
  expect(chat.quotedText()).toBe('a quote');
  chat.startTemplate('/skill-creator ');
  expect(chat.draft()).toBe('/skill-creator edited');
  chat.switchOwner('B');
  chat.newDraft('/work', 'workspace');
  chat.startTemplate('/skill-creator ');
  expect(chat.draft()).toBe('/skill-creator ');
});

test('returning from a template restores input from the implicit initial workspace', () => {
  const chat = createSessions({ snapshot: { sessions: [], workspaces: [{path:'/work'}] } } as never,
    () => ({} as never), () => ({ connected: true } as never));
  chat.draft.set('initial draft');
  chat.startTemplate('/skill-creator ', 'workspace');
  chat.newDraft('/work', 'workspace');
  expect(chat.draft()).toBe('initial draft');
  chat.startTemplate('/skill-creator ', 'workspace');
  chat.newDraft('/work', 'other');
  expect(chat.draft()).toBe('');
});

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
