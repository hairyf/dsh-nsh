import { mount, signal, Text, View } from 'nsh';
import { Button, Input } from 'nsh/base';
import { Backend } from 'dsh-native';
import { appPlugins } from "../../inject/app";
import type { AppPluginAdapter } from "../../inject/app-types";
import { createDshStore } from '../../shared/app-store';
import { Shell } from '../shell/shell';

mount(() => {
  const name = 'sample-mode';
  const sample: AppPluginAdapter = {
    meta: {id:name, packageName:name, icon:'puzzle', title:{zh:name,en:name}, description:{zh:name,en:name}},
    mountPoints:['app.mode', 'app.settings', 'app.configuration'],
    configuration: {
      render: ({back}) => <Button testID="sample-configuration-back" onPress={back}><Text>Back to plugins</Text></Button>,
    },
    settings: () => [{
      id:'options', icon:'sliders', title:'Sample options', detail:'Sample page', keywords:'custom',
      render: () => <Text testID="sample-options">Sample settings</Text>,
    }],
    mode(p) {
      // Intentionally local: remounting the mode must fail the draft assertion.
      const Frame = p.Frame;
      const drawer = signal(false);
      const SidebarBody = () => <View testID="sample-sidebar" style={{flex:1}} />;
      const Content = () => {
        const draft = signal('');
        return <View style={{flex:1,padding:48,gap:12}}>
        <Button testID="sample-open" onPress={() => p.openSettings?.()}><Text>Settings</Text></Button>
        <Button testID="sample-plugins" onPress={p.sidebarContent?.openPlugins}><Text>Plugins</Text></Button>
        <Button testID="sample-classic" onPress={p.switchMode}><Text>Classic</Text></Button>
        <Input testID="sample-draft" value={draft()} onChange={({value}) => draft.set(value)} style={{height:44}} />
        </View>;
      };
      return <Frame SidebarBody={SidebarBody} Content={Content} layout={{
        rail:p.desktopSidebar.folded, width:()=>284,minWidth:232,maxWidth:400,minContentWidth:320,
        resize:()=>{}, fold:()=>p.compact ? drawer.set(true) : p.desktopSidebar.setFolded(!p.desktopSidebar.folded()),
        drawerOpen:drawer, setDrawer:drawer.set, search:()=>{},
      }}/>;
    },
  };
  (appPlugins as AppPluginAdapter[]).splice(0, appPlugins.length, sample);
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.settings.lang = 'en';
  snapshot.runtime.connected = false;
  let enabled = true;
  const ok = (value: unknown) => JSON.stringify({ok:true,value});
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, raw) {
      if (action === 'plugins/toggleBundle') {
        const change = JSON.parse(raw);
        if (change.name !== name) throw Error('Unexpected plugin');
        enabled = change.enabled;
        return ok({application:'applied'});
      }
      if (action === 'plugins/bundles') return ok([{name, rows:[], installed:true, enabled, official:false}]);
      if (action === 'skills/inventory') return ok({ items: ['Review', 'Writing'].map(title => ({
        name:title, description:'A long skill summary for narrow panes and the two-column library layout.',
        path:'/home/me/skills/' + title + '/SKILL.md', source:'user', enabled:true, manageable:true, modelInvocable:true,
      })) });
      if (action === 'plugins/list' || action === 'plugins/market') return ok([]);
      return ok(null);
    },
    startRuntime:()=>'', runtimeSnapshot:()=>'', startServer:()=>'', pollEventsJson:()=>'[]',
    version:()=>'', profile:()=>'', defaultHome:()=>'', serverUrl:()=>'', port:()=>0,
  });
  return <View style={{flex:1}}>
    <Button testID="ready" onPress={() => {store.runtime.update(r=>({...r,connected:true}));store.starting.set(false);}}><Text>Ready</Text></Button>
    <Shell store={store}/>
  </View>;
});
