import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Slot, slots, inject } from "../../inject/slots";
import type { DshStore } from "../../shared/app-store";

mount(() => {
  const store = { activeSessionId: () => "s" } as DshStore;
  const installed = signal(false);
  let stop = () => {};
  const enable = () => {
    stop = inject("conversation.input.right", () =>
      slots.register(
        {
          name: "conversation.input.right",
          id: "sample",
          priority: -1,
          inject: () => ({ label: "enabled" }),
        },
        (p) => <Text testID="contributed">{String(p.label)}</Text>,
      ),
    );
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
      <Text>{installed() ? "Ready" : "Idle"}</Text>
    </View>
  );
});
