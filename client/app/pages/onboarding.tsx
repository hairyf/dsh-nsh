import { effect, keymap, platform, safeArea, signal, View } from "nsh";
import { BackHandler } from "nsh/mobile";
import { Button, colors } from "../../components/gallery-ui/index";
import { cancelModal, modalOpen } from "../../components/native/modal-escape";
import type { DshStore } from "../../shared/app-store";
import type { AppPage } from "../types/navigation";
import { FirstLaunch } from "../ui/first-launch";
import type { MobileConnection } from "../utils/mobile-connection";
import { MobileDevices } from "./devices/mobile-devices";
import { LocalInstall } from "./local-install";

export function Onboarding(props: {
  store: DshStore;
  connection: MobileConnection;
  onDone: (target: AppPage) => void;
}) {
  const { store, connection } = props;
  // Wait for device restoration to choose this screen before consuming the first launch.
  const firstVisit =
    !connection.mode() && !connection.welcomeSeen() && !connection.canReturnToApp();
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
  const dismiss = () => {
    if (modalOpen()) {
      cancelModal();
      return true;
    }
    return connection.busy() || connection.returnToApp();
  };
  effect(() => {
    if (installing()) return;
    const release = keymap.bind("escape", dismiss, { when: "always" });
    const unsubscribe = platform.os === "android" ? BackHandler.on("press", dismiss) : undefined;
    return () => {
      release();
      unsubscribe?.();
    };
  });

  return (
    <If
      when={!installing()}
      else={
        <LocalInstall
          store={store}
          onStart={connection.chooseLocal}
          onLeave={connection.leaveLocalSetup}
          onBack={back}
          onDone={done}
          onSwitchRemote={back}
        />
      }
    >
      <View
        testID="mobile-onboarding-devices"
        style={{ flex: 1, backgroundColor: colors.background, paddingTop: safeArea().top }}
      >
        <If when={connection.canReturnToApp()}>
          <View
            style={{
              alignSelf: "flex-start",
              paddingLeft: Math.max(8, safeArea().left),
              flexShrink: 0,
            }}
          >
            <Button
              testID="onboarding-back-to-app"
              variant="ghost"
              icon="back"
              disabled={connection.busy()}
              label={store.settings().lang === "zh-CN" ? "返回应用" : "Back to app"}
              onPress={dismiss}
            />
          </View>
        </If>
        <MobileDevices
          onboarding
          onRunLocal={runLocal}
          store={store}
          compact
          mobileConnection={connection}
          navigate={(to) => {
            if (to === "chats") done();
          }}
        />
        <If when={firstVisit}>
          <FirstLaunch />
        </If>
      </View>
    </If>
  );
}
