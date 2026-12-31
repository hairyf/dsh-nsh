import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Slot, slotRegistry } from "../../inject/slots";
import type { DshStore } from "../../shared/app-store";

mount(() => {
  const store = { activeSessionId: () => "s" } as DshStore;
  const { slots, inject } = slotRegistry(store);
  const installed = signal(false);
  let stop = () => {};
  const enable = () => {
    const registrations = [
      inject("conversation.input.right", () =>
        slots.register(
          {
            name: "conversation.input.right",
            id: "sample",
            priority: -1,
            inject: () => ({ label: "enabled" }),
          },
          (p) => <Text testID="contributed">{String(p.label)}</Text>,
        ),
      ),
      slots.register({ name: "conversation.input.right", id: "leading", order: -10 }, () => (
        <Text testID="first">First</Text>
      )),
      slots.register({ name: "shell.bottom" }, () => <Text testID="single">Bottom</Text>),
      slots.register({ name: "main", key: "other" }, () => <Text testID="wrong">Other</Text>),
      slots.register({ name: "main", key: "conversation" }, () => (
        <Text testID="keyed">Conversation</Text>
      )),
      slots.register({ name: "shell.quota-notice", priority: -1, select: () => null }, () => (
        <Text testID="wrong">Declined</Text>
      )),
      slots.register({ name: "shell.quota-notice", select: (p) => p.sessionId }, (p) => (
        <Text testID="chain">{String(p.matched)}</Text>
      )),
      slots.register({ name: "conversation.hero.headline", id: "wrap" }, (p) => (
        <View testID="wrap">{p.children as import("nsh").JSX.Element}</View>
      )),
    ];
    stop = () => registrations.reverse().forEach((dispose) => dispose());
    installed.set(true);
  };
  return (
    <View>
      <Button testID="enable" onPress={enable}>
        <Text>Install</Text>
      </Button>
      <Button
        testID="disable"
        onPress={() => {
          stop();
          installed.set(false);
        }}
      >
        <Text>Remove</Text>
      </Button>
      <Slot store={store} name="conversation.input.right">
        <Text testID="fallback">Empty</Text>
      </Slot>
      <Slot store={store} name="shell.bottom" />
      <Slot store={store} name="main" entryKey="conversation" />
      <Slot store={store} name="shell.quota-notice" />
      <Slot store={store} name="conversation.hero.headline" entryKey="any">
        <Text testID="headline">Hello</Text>
      </Slot>
      <Text>{installed() ? "Ready" : "Idle"}</Text>
    </View>
  );
});
