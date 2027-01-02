import { mount, setColorScheme, signal, Storage, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../../client/shared/app-store";
import { Shell } from "../../../../../client/app/shell/shell";
import { switchLook } from "../../../../../client/components/gallery-ui/look/switch";
import { modeInventory } from "../../shared/mode-inventory";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = false;
  snapshot.settings.lang = 'en';
  snapshot.sessions = [{ id:'demo', title:'Example', preset:'standard', permission:'workspace-write', backend:'dsh', state:'idle', updatedAt:10, createdAt:10, messageCount:1, preview:'' }];
  let transcript: unknown;
  let enabled = false, ready = false, timeout = false, inactive = false;
  let conflict = false;
  let holdInventory = false, failInventory = false;
  let releaseInventory: (() => void) | undefined;
  const reads = signal('');
  const premature = signal(false);
  const preview = signal(false);
  function restore() {
    enabled = holdInventory = true;
    store.runtime.update(r => ({...r, connected:true}));
  }
  void Storage.getItem('fixture.preview').then(value => {
    if (value === '1') {
      store.updateSettings({ lang:'zh-CN' });
      restore();
      preview.set(true);
    }
  });
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    async dispatchAsync(action, args) {
      if (action === 'plugins/list' && ready && holdInventory) {
        reads.set('Checking inventory');
        await new Promise<void>(resolve => { releaseInventory = resolve; });
        if (failInventory) { failInventory = false; return JSON.stringify({ ok: false, error: 'Inventory unavailable' }); }
      }
      return this.dispatch(action, args);
    },
    dispatch(action, args) {
      if (action === "mobile/installed") return ok(true);
      if (action === "dsh/http" && (!ready || holdInventory)) premature.set(true);
      if (action === "settings/update") return ok({ ...snapshot.settings, ...JSON.parse(args) });
      if (action === "plugins/toggleBundle") {
        const change = JSON.parse(args);
        if (timeout) return JSON.stringify({ ok: false, error: 'pluginManager/setBundleEnabled: timed out waiting for the Host' });
        if (change.name !== 'ds-bot') return ok({ application: 'failed' });
        enabled = change.enabled;
        return ok({ application: 'applied' });
      }
      if (action === 'plugins/list') {
        reads.set(ready ? 'Ready inventory' : 'Startup inventory');
        const rows = modeInventory(enabled).plugins;
        if (inactive && rows.length) rows[0].fiberPhase = 'pending';
        if (conflict && rows.length) {
          rows[0].fiberPhase = 'failed';
          rows[0].diagnostic = "The requested module '@deepseek-ai/dsh-llm' does not provide an export named 'assertNever'";
        }
        return ok(ready ? rows : []);
      }
      if (action === 'plugins/bundles') return ok(modeInventory(enabled).bundles);
      return ok(action === 'sessions/get' ? transcript : null);
    },
    startRuntime:() => '', runtimeSnapshot:() => '', startServer:() => '', pollEventsJson:() => '[]',
    version:() => '', profile:() => '', defaultHome:() => '', serverUrl:() => '', port:() => 0,
  });
  // App starts its runtime before mounting Shell; keep the engine busy until Ready.
  store.starting.set(true);
  transcript = {...store.transcript(), sessionId:'demo', title:'Example'};
  const outcome = signal('');
  const toggle = (enabled: boolean) => {
    void store.management.pluginChange('plugins/toggleBundle', { name: 'ds-bot', enabled })
      .then(applied => outcome.set(applied ? 'Applied' : 'Rejected'));
  };
  const on = switchLook(() => true), off = switchLook(() => false);
  return <View style={{flex:1}}>
    <If when={!preview()}>
    <If when={premature()}><Text>Premature RPC</Text></If>
    <View style={{flexDirection:'row',gap:8}}>
      <Button testID="connect" onPress={() => {store.starting.set(true); store.runtime.update(r => ({...r, connected:true}));}}><Text>Connect</Text></Button>
      <Button testID="ready" onPress={() => {ready = true; store.starting.set(false);}}><Text>Ready</Text></Button>
      <Button testID="enable-mode" onPress={() => toggle(true)}><Text>Enable</Text></Button>
      <Button testID="disable-mode" onPress={() => toggle(false)}><Text>Disable</Text></Button>
      <Button testID="timeout" onPress={() => {timeout = true; toggle(true);}}><Text>Timeout</Text></Button>
    </View>
    <View style={{flexDirection:'row',gap:8}}>
      <Text>{outcome()}</Text>
      <Text>{reads()}</Text>
      <Button testID="conflict" onPress={() => {conflict = true; toggle(true);}}><Text>Conflict</Text></Button>
      <Button testID="pending" onPress={() => {inactive = true; toggle(true);}}><Text>Pending</Text></Button>
      <Button testID="activated" onPress={() => {inactive = false;}}><Text>Active</Text></Button>
      <Button testID="zh" onPress={() => store.updateSettings({lang:'zh-CN'})}><Text>中文</Text></Button>
      <Button testID="dark" onPress={() => setColorScheme('dark')}><Text>Dark</Text></Button>
      <Button testID="light" onPress={() => setColorScheme('light')}><Text>Light</Text></Button>
      <Text>{`${on.thumbStyle.backgroundColor}/${off.thumbStyle.backgroundColor}`}</Text>
      <Text>{`${on.thumbStyle.backgroundImage}/${off.thumbStyle.backgroundImage}`}</Text>
      <Text>{store.activeSessionId() || 'no-selection'}</Text>
    </View>
    <View style={{flexDirection:'row',gap:8}}>
          <Button testID="hide-controls" onPress={() => preview.set(true)}>
            <Text>Hide</Text>
          </Button>
      <Button testID="restore" onPress={restore}><Text>Restore</Text></Button>
      <Button testID="release" onPress={() => {holdInventory = false; releaseInventory?.();}}><Text>Release</Text></Button>
      <Button testID="fail" onPress={() => {failInventory = true; holdInventory = false; releaseInventory?.();}}><Text>Fail</Text></Button>
      <Button testID="offline" onPress={() => store.runtime.update(r => ({...r, connected:false}))}><Text>Offline</Text></Button>
      <Button testID="other-device" onPress={() => {
        enabled = false;
        holdInventory = true;
        store.activateDevice('other');
      }}><Text>Other</Text></Button>
      <Button testID="local-device" onPress={() => {
        enabled = true;
        store.activateDevice(null);
      }}><Text>Local</Text></Button>
      <Button testID="incompatible" onPress={() => store.management.bundles.update(rows =>
        rows.map(row => ({...row, incompatible:true}))) }><Text>Incompatible</Text></Button>
      <Button testID="removed" onPress={() => {
        store.management.plugins.set([]);
        store.management.bundles.set([]);
      }}><Text>Removed</Text></Button>
    </View>
    </If>
    <Shell store={store}/>
  </View>;
});
