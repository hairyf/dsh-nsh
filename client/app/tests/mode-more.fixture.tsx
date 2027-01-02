import { computed, mount, platform, signal, Text, View } from "nsh";
import type { AppPluginAdapter } from "../../inject/app-types";
import { ModeMenu, type Modes } from "../shell/modes";

mount(() => {
  const items = ["Alpha", "Beta"].map((id): AppPluginAdapter => ({
    meta: { id, packageName: id, icon: "puzzle", title: { zh: id, en: id }, description: { zh: id, en: id } },
    mountPoints: ["app.mode"],
  }));
  const selected = signal("classic");
  const modes: Modes = {
    restoring: computed(() => false),
    preview: computed(() => undefined),
    available: computed(() => items),
    listed: computed(() => items),
    active: computed(() => items.find(item => item.meta.id === selected())),
    select: id => selected.set(id),
    failed: () => false, refreshing: () => false, issue: () => "", retry() {}, cycle() {},
  };
  return <View style={{ width: 240, padding: 12 }}>
    <ModeMenu modes={modes} zh={false} titleBar={platform.desktop} />
    <Text>{`Current: ${selected()}`}</Text>
  </View>;
});
