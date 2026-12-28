import { NoticeToast } from "../ui/notice-toast";
import { mount, signal, Text, View } from "nsh";
import type { RuntimeStatus } from "../../shared/domain-types";
import { RuntimeUpdate } from "../features/sessions/runtime-update";

mount(() => {
  const visible = signal(true);
  const calls = signal(0);
  const polls = signal(0);
  const runtime = signal({
    connected: false,
    dshPid: null,
    dshVersion: "0.3.0-rc.2",
  } as RuntimeStatus);
  let finish = () => {};
  const store = {
    runtime,
    deviceScope: () => "local",
    async requestAsync<T>(action: string, args?: Record<string, unknown>): Promise<T> {
      if (action === "runtime/updateCheck")
        return { current: "0.3.0-rc.2", latest: "0.3.0-rc.5" } as T;
      if (action === "runtime/updateProgress") {
        polls.update((n) => n + 1);
        return { stage: "download", percent: 58 } as T;
      }
      if (
        action !== "runtime/updateApply" ||
        args?.current !== "0.3.0-rc.2" ||
        args.latest !== "0.3.0-rc.5" ||
        Object.keys(args).length !== 2
      )
        throw Error("Unexpected request");
      calls.update((n) => n + 1);
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      if (calls() === 1) throw Error("Verification failed");
      runtime.set({ ...runtime(), dshVersion: "0.3.0-rc.5", dshPid: 11 });
      return runtime() as T;
    },
  };
  return (
    <View style={{ flex: 1, alignItems: "center" }}>
      <NoticeToast />
      <If when={visible()}>
        <RuntimeUpdate store={store} t={(_, en) => en} />
      </If>
      <View
        testID="connect"
        onPress={() => runtime.set({ ...runtime(), connected: true, dshPid: 10 })}
      >
        <Text>Connect</Text>
      </View>
      <View testID="disconnect" onPress={() => runtime.set({ ...runtime(), connected: false })}>
        <Text>Disconnect</Text>
      </View>
      <Text>{`applies:${calls()} version:${runtime().dshVersion}`}</Text>
      <Text>{`polls:${polls()}`}</Text>
      <View testID="finish" onPress={() => finish()}>
        <Text>Finish</Text>
      </View>
      <View testID="toggle" onPress={() => visible.set(!visible())}>
        <Text>Toggle</Text>
      </View>
    </View>
  );
});
