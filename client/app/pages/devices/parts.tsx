import { DialogNotice } from "../../ui/notice-toast";
import { modalEscape } from "../../../components/native/modal-escape";
import { Canvas, type JSX, platform, Text, View, type ViewStyle } from "nsh";
import { Dialog } from "../../../components/native/dialog";
import { backdrop, Button, colors, dialogCard, dialogTitle, finish, type IconName } from "../../../components/gallery-ui/index";

export function pane(): ViewStyle {
  return { ...finish.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    borderRadius: 28, borderCurve: "continuous" };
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

// Extra device glyphs on the Gallery icon grid, using the same monochrome stroke.
export function DeviceGlyph(p: { name: "lan" | "relay" | "laptop"; size: number; tint?: string }) {
  return <Canvas style={{ width: p.size, height: p.size, pointerEvents: "none" }} draw={(c, { width }) => {
    c.scale(width / 24, width / 24);
    c.lineJoin = c.lineCap = "round";
    c.strokeStyle = p.tint ?? colors.muted;
    c.lineWidth = 1.6;
    c.beginPath();
    switch (p.name) {
      case "lan":
        c.arc(12, 12, 2.5, 0, 2 * Math.PI);
        for (const radius of [6.5, 10.5]) {
          for (const angle of [0, Math.PI]) {
            const start = angle - 0.8;
            c.moveTo(12 + radius * Math.cos(start), 12 + radius * Math.sin(start));
            c.arc(12, 12, radius, start, angle + 0.8);
          }
        }
        break;
      case "relay":
        c.moveTo(7, 19); c.lineTo(16, 19);
        c.bezierCurveTo(24, 19, 25, 6, 16, 5);
        c.bezierCurveTo(12, 4.5, 9, 7, 8.5, 11.5);
        c.moveTo(9.7, 8.1); c.bezierCurveTo(1, 6.5, -1, 19, 7, 19);
        break;
      case "laptop":
        c.roundRect(3.5, 4, 17, 12.5, 1.5);
        c.roundRect(1, 16.5, 22, 3.5, 1.5);
        c.moveTo(10.5, 7); c.lineTo(13.5, 7);
        break;
    }
    c.stroke();
  }} />;
}
