import { expect, test } from 'bun:test';
import { alertTitle, approvalText, snippet, turnOutcome } from '../../app/utils/notify/chat_alerts';
import { learnLiveTitles, liveActivityOf } from '../../app/utils/notify/live_activity';

test('turn outcome distinguishes limit, stop, interruption, blocked and errors without raw diagnostics',()=>{
  expect(turnOutcome('max-tokens',false)).toEqual({kind:'done',text:'Ended · Output limit reached'});
  expect(turnOutcome('aborted',false).kind).toBe('stopped');
  expect(turnOutcome('blocked',false).text).toBe('This turn was blocked');
  expect(turnOutcome('interrupted',false).text).toBe('Interrupted · Turn did not finish');
  expect(turnOutcome('error',false,'private','MISSING_CREDENTIAL').text).toBe('Error · No API key set');
  expect(turnOutcome('completed',true,'**好了**').text).toBe('已完成 · 好了');
  expect(approvalText('pwsh','run **tests**',false)).toBe('Needs approval: Run command · run tests');
  expect(alertTitle('sk-1234567890abcdef',false)).toBe('sk-12345••••••');
  expect(snippet('一🙂三',2)).toBe('一🙂…');
});

test('waiting request wins, roots are counted once and only real approvals supply actions',()=>{
  const runs=[{target:'a',since:20,title:'A'},{target:'a',subagent:true,since:10},{target:'b',since:40}];
  const p={mood:'notification' as const,target:'a',runs,foreground:false,chinese:false,
    pending:[{target:'b',question:true},{target:'a',question:false,approvable:true,eventId:'approval'}]};
  expect(liveActivityOf(p)).toMatchObject({target:'a',title:'A',kind:'waiting',requestId:'approval',badgeCount:1,sinceMs:10,text:'Needs approval · 2 chats running'});
  expect(liveActivityOf({...p,target:'b'})?.requestId).toBeUndefined();
  expect(liveActivityOf({...p,mood:'attention',foreground:true,target:'ended'})).toMatchObject({kind:'running',target:'b'});
  expect(liveActivityOf({...p,mood:'error'})).toMatchObject({kind:'failed',badgeCount:2});
  expect(liveActivityOf({...p,mood:'attention',showDone:false,runs:[]})).toBeNull();
});

test('remember the focused title, cap cache and retain running stage copy',()=>{
  const titles=new Map<string,string>();
  const runs=[{target:'a',title:'Old'},{target:'b',title:'B'}];
  learnLiveTitles(titles,runs,{target:'a',title:'Renamed'},1);
  expect([...titles]).toEqual([['a','Renamed']]);
  const base={titles,foreground:false,chinese:false,target:'a',runs:[],pending:[]};
  expect(liveActivityOf({...base,mood:'attention'})?.title).toBe('Renamed');
  for(const [mood,chip] of [['working','Working'],['thinking','Thinking'],['juggling','Helpers'],['sweeping','Tidying']] as const)
    expect(liveActivityOf({...base,runs,mood})?.chip).toBe(chip);
});
