import { mount, signal, Text, View, windowSize } from "nsh";
import type { DshStore } from "../../shared/app-store";
import { Schedules } from "../pages/automation";

mount(() => {
  const chat = signal(false);
  const store = {
    settings: () => ({ lang: "zh-CN" }),
    workspaces: () => [],
    management: {
      observe() {},
      tasks: () => [],
      errors: () => ({}),
      busy: () => false,
      async refresh() {},
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1 }}>
      <Schedules store={store} navigate={() => {}} compact={windowSize().width < 640} startChat={() => chat.set(true)} />
      <If when={chat()}><Text testID="chat-started">Chat started</Text></If>
    </View>
  );
});
