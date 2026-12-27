import { effect } from 'nsh';
import { supportsPluginUI } from './visibility';
import type { connectBridge } from '../../client/shared/bridge';
import type { createManagement } from '../../client/shared/management';
import { isPluginInstalled } from './types';
import { sidechatMeta } from './sidechat/meta';
import { supermeshMeta } from './supermesh/meta';
import { thirdKernelMeta } from './third-kernel/meta';
import { createKernelPicker } from './third-kernel/picker';

export function createExtensions(
  bridge: ReturnType<typeof connectBridge>, management: ReturnType<typeof createManagement>,
  connected:()=>boolean, session:()=>string|null, chinese:()=>boolean,
  selected:(sessionId:string,provider:string,model:string)=>void,
) {
  const enabled=(name:string)=>connected()&&isPluginInstalled({management},name);
  const available=()=>enabled(thirdKernelMeta.packageName);
  const kernel=createKernelPicker(bridge,session,chinese,selected,available);
  let wasAvailable=available();
  effect(()=>{
    const current=available();
    if(wasAvailable && !current)kernel.invalidate();
    wasAvailable=current;
  });
  const commands=[{name:'btw',meta:sidechatMeta,aliases:['side'],usage:'<question>'},{name:supermeshMeta.id,meta:supermeshMeta},{
    name:'kernel',meta:thirdKernelMeta,overlay:'plugin:kernel' as const,
    start:()=>{ kernel.target.set(null); void kernel.load(); },
  }];
  // A remote host may advertise the same command independently of the local adapter.
  const hidden = new Set(commands.filter(c=>!supportsPluginUI(c.meta)).flatMap(c=>[c.name,...(c.aliases ?? [])]));
  const commandVisible = (name:string) => !hidden.has(name.toLowerCase());
  return {
    commandVisible,
    kernel,
    modelAvailable:(provider:string)=>!provider.startsWith(`${thirdKernelMeta.id}-`) || enabled(thirdKernelMeta.packageName),
    reset:()=>kernel.reset(),
    commands:()=>commands.filter(c=>commandVisible(c.name) && enabled(c.meta.packageName)).map(c=>({
      name:c.name,aliases:c.aliases,usage:c.usage,group:c.overlay?'model':'plugin',source:'plugin' as const,description:c.meta.description[chinese()?'zh':'en'],
    })),
    dispatch(name:string,backend:string,open:(id:`plugin:${string}`)=>boolean,needSession:(name:string)=>boolean,route:((cmd:string,arg:string)=>void)|undefined,arg:string){
      if(!commandVisible(name)){
        bridge.showNotice('/'+name,chinese()?'命令不可用':'Command unavailable','warning');
        return false;
      }
      const command=commands.find(c=>c.name===name);
      if(!command)return undefined;
      if(!enabled(command.meta.packageName)){
        bridge.showNotice('/'+name,(chinese()?'请启用 ':'Enable ')+command.meta.packageName,'warning');
        return false;
      }
      if(!command.overlay){if(!route)return false;route(command.name,arg);return true;}
      if(backend!=='dsh')return needSession(name);
      command.start();
      return open(command.overlay);
    },
  };
}
