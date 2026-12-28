import { mount, platform, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { createAppUpdate, UpdateAction } from "../shell/app-update";

mount(() => {
  const event = signal("");
  let finish = () => {};
  let attempts = 0;
  const update = createAppUpdate({
    async checkForUpdate() {
      return {
        version: "0.1.0-alpha.3",
        url: "https://example.com/app",
        canInstall: platform.os !== "ios",
        shell: false,
      };
    },
    async downloadUpdate(report) {
      report?.({ received: 47, total: 100 });
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      if (++attempts === 1) throw Error("Offline");
    },
    async installAndRestart() {
      event.set("installed");
    },
    async openUrl(url) {
      event.set(url);
      return { opened: true };
    },
  });
  update.attach(
    () => true,
    (message) => event.set(message),
  );
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: 44, justifyContent: "center", alignItems: "flex-end" }}>
        <UpdateAction zh settings={!platform.desktop} update={update} />
      </View>
      <Button testID="check" onPress={() => void update.run(true, true)}>
        <Text>Check</Text>
      </Button>
      <Button testID="finish" onPress={() => finish()}>
        <Text>Finish</Text>
      </Button>
      <Text>{event()}</Text>
    </View>
  );
});
