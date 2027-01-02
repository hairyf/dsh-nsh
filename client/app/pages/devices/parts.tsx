import { DialogNotice } from "../../ui/notice-toast";
import { modalEscape } from "../../../components/native/modal-escape";
import { LucideIcon } from "../../../components/gallery-ui/toast-icons";
import { type JSX, platform, Text, View, type ViewStyle } from "nsh";
import { Dialog } from "../../../components/native/dialog";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogTitle,
  sectionSurface,
  type IconName,
} from "../../../components/gallery-ui/index";

export function pane(): ViewStyle {
  return platform.desktop ? sectionSurface() : { ...sectionSurface(), borderRadius: 28 };
}

export function Heading(p: { text: string }) {
  return <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.text }}>{p.text}</Text>;
}

export function Caption(p: { text: string; error?: boolean; center?: boolean }) {
  return <Text style={{ fontSize: 12, lineHeight: 17, color: p.error ? colors.danger : colors.muted,
    textAlign: p.center ? "center" : "left" }}>{p.text}</Text>;
}

export function Pill(p: { text: string }) {
  return <View style={{ borderRadius: 99, borderWidth: 0.5, borderColor: colors.line, backgroundColor: colors.inset, paddingHorizontal: 8, paddingVertical: 2 }}>
    <Text style={{ color: colors.muted, fontSize: 11, fontWeight: "500", fontVariant: "tabular-nums" }}>{p.text}</Text>
  </View>;
}

export function DeviceAction(p: { label: string; onPress: () => void; testID?: string; icon?: IconName; disabled?: boolean }) {
  return <Button testID={p.testID} label={p.label} icon={p.icon} disabled={p.disabled} onPress={p.onPress}
    variant={p.icon ? "secondary" : "ghost"} />;
}

export function DeviceDialog(p: { title: string; close: () => void; children: JSX.Element; alert?: boolean }) {
  modalEscape(() => true, () => p.close());
  return <Dialog open animation="fade" role={p.alert ? "alertdialog" : "dialog"} accessibilityLabel={p.title}
    onOpenChange={({ open }) => { if (!open) p.close(); }} backdropStyle={backdrop()}
    style={{ margin: "auto", width: platform.desktop ? 380 : 340, maxWidth: "90%", maxHeight: "92%" }}>
    <View style={{ ...dialogCard(), maxHeight: "100%" }}>
      <Text style={dialogTitle()}>{p.title}</Text>
      {p.children}
    </View>
    <DialogNotice />
  </Dialog>;
}

const deviceIcons = { lan: "radio", relay: "cloud", laptop: "laptop" } as const;

export function DeviceGlyph(p: { name: keyof typeof deviceIcons; size: number; tint?: string }) {
  return <LucideIcon name={deviceIcons[p.name]} size={p.size} tint={p.tint ?? colors.muted} />;
}
