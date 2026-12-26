import {mount,Text} from 'nsh';
import {Backend} from 'dsh-native';
import {createDshStore} from '../../../shared/app-store';

mount(()=>{
  const snapshot=JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected=true;
  snapshot.settings.defaultPermission='danger-full-access';
  snapshot.settings.activeBackend='dsh';
  snapshot.sessions=[];
  const ok=(value:unknown)=>JSON.stringify({ok:true,value});
  const picks:string[]=[];
  const store=createDshStore({
    bootstrapJson:()=>JSON.stringify(snapshot),
    dispatch(action,args){
      if(action==='sessions/create'){
        const {permission,setup}=JSON.parse(args);
        picks.push(`${permission}:${setup?.permission}`);
        return ok({id:String(picks.length),backend:'dsh',permission,title:'Test'});
      }
      if(action==='sessions/get')return ok({sessionId:JSON.parse(args).sessionId,running:false,items:[],questions:[],approvals:[],permission:picks.at(-1)?.split(':')[0]});
      return ok(null);
    },
    startRuntime:()=>'',runtimeSnapshot:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',
    version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0,
  });
  store.createSession();
  store.newDraft();
  store.chooseSetup({permission:'read-only'});
  store.createSession();
  return <Text>{picks.join('|')}</Text>;
});
