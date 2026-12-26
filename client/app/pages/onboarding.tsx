import { effect, platform, safeArea, signal, View } from "nsh";
import { BackHandler } from "nsh/mobile";
import { connectionBackground } from "./devices/connection-layout";
import { cancelModal, modalOpen } from "../../components/native/modal-escape";
import type { DshStore } from "../../shared/app-store";
import type { AppPage } from "../types/navigation";
import type { MobileConnection } from "../utils/mobile-connection";
import { MobileDevices } from "./devices/mobile-devices";
import { LocalInstall } from "./local-install";

export function Onboarding(props: {
  store: DshStore;
  connection: MobileConnection;
  onDone: (target: AppPage) => void;
}) {
  const { store, connection } = props;
  const installing = signal(false);
  const back = () => installing.set(false);
  const runLocal = () => {
    if (connection.busy() || !connection.localAvailable) return;
    if (connection.mode()?.kind === "local" && store.runtime().connected) connection.chooseLocal();
    else installing.set(true);
  };
  const done = () => {
    if (store.runtime().connected) props.onDone("chats");
  };
  effect(() => {
    if (platform.os === "android" && !installing()) return BackHandler.on("press", () => {
      if (!modalOpen()) return connection.busy();
      cancelModal();
      return true;
    });
  });

  return <If when={!installing()} else={
    <LocalInstall store={store} onStart={connection.chooseLocal} onLeave={connection.leaveLocalSetup}
      onBack={back} onDone={done} onSwitchRemote={back} />
  }>
    <View testID="mobile-onboarding-devices" style={{ flex: 1, backgroundColor: connectionBackground(), paddingTop: safeArea().top }}>
      <MobileDevices onboarding onRunLocal={runLocal} store={store} compact mobileConnection={connection}
        navigate={to => { if (to === "chats") done(); }} />
    </View>
  </If>;
}
