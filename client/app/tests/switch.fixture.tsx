import { mount, signal, Text, View } from "nsh";
import { LabeledToggle } from "../../components/gallery-ui";
import { switchLook } from "../../components/gallery-ui/look/switch";
import { Flag } from "../features/providers/controls";

mount(() => {
  const value = signal(false);
  const look = switchLook(value);
  return (
    <View style={{ padding: 24, gap: 24 }}>
      <LabeledToggle label="Multiple" value={value()} onChange={(v) => value.set(v)} />
      <Flag label="Locked" disabled value={value()} change={(v) => value.set(v)} />
      <Text>{`${look.thumbStyle.backgroundColor}/${look.thumbStyle.backgroundImage}`}</Text>
    </View>
  );
});
