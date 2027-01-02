import { mount, signal, Text, View } from "nsh";
import { Button } from "../../components/gallery-ui";
import { general, updateGeneral } from "../config/general";
import { DesktopLifecycle } from "../shell/desktop-lifecycle";
import type { DshStore } from "../../shared/app-store";

mount(() => {
  const calls = signal<string[]>([]);
  const running = signal(false);
  const background = signal(false);
  const store = {
    settings: () => ({ lang: "en" }),
    runtime: () => ({ connected: true }),
    transcript: () => ({ running: running() }),
    sessions: () => [{ state: background() ? "running" : "idle" }],
    backend: {
      keepAwake(enabled: boolean) {
        queueMicrotask(() => calls.update((events) => [...events, enabled ? "on" : "off"]));
        return true;
      },
    },
  } as unknown as DshStore;
  return <View>
    <DesktopLifecycle store={store} create={() => {}} canCreate={false} />
    <Button label="Task" onPress={() => running.set(!running())} />
    <Button label="Background" onPress={() => background.set(!background())} />
    <Button label="Preference" onPress={() => updateGeneral({ preventSleep: !general().preventSleep })} />
    <Text>{"Calls " + calls().join(",")}</Text>
  </View>;
});
