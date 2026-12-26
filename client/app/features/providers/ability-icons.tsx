// SVG paths: dsh-unified-provider/src/client/ui/ability-icons.tsx (MIT, see brand-NOTICES.txt).
import { Image, View } from "nsh";
import { colors, isDark, Tip } from "../../../components/gallery-ui/index";

const glyphs = {
  "Eye": "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696a10.75 10.75 0 0 1 19.876 0a1 1 0 0 1 0 .696a10.75 10.75 0 0 1-19.876 0\" /><circle cx=\"12\" cy=\"12\" r=\"3\" />",
  "Brain": "<path d=\"M12 18V5m3 8a4.17 4.17 0 0 1-3-4a4.17 4.17 0 0 1-3 4m8.707-6.706A3 3 0 1 0 12 5a3 3 0 1 0-5.707 1.294\" /><path d=\"M17.996 5.125a4 4 0 0 1 2.526 5.77\" /><path d=\"M18 18a4 4 0 0 0 2-7.465\" /><path d=\"M19.967 17.482a4 4 0 1 1-7.967.517a4 4 0 1 1-7.967-.517\" /><path d=\"M6 18a4 4 0 0 1-2-7.465\" /><path d=\"M6.004 5.125a4 4 0 0 0-2.526 5.77\" />",
  "Wrench": "<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z\" />",
  "Image": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\" /><circle cx=\"9\" cy=\"9\" r=\"2\" /><path d=\"m21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21\" />",
  "AudioLines": "<path d=\"M2 10v3m4-7v11m4-14v18m4-13v7m4-10v13m4-8v3\" />",
  "Video": "<path d=\"m16 13l5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5\" /><rect width=\"14\" height=\"12\" x=\"2\" y=\"6\" rx=\"2\" />",
  "Paperclip": "<path d=\"m16 6l-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551\" />",
  "Search": "<path d=\"m21 21l-4.34-4.34\" /><circle cx=\"11\" cy=\"11\" r=\"8\" />",
  "Info": "<circle cx=\"12\" cy=\"12\" r=\"9.5\"/><path d=\"M12 11v6\"/><circle cx=\"12\" cy=\"7.5\" r=\".5\"/>"
};

function glyph(name: keyof typeof glyphs, color: string) {
  return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + glyphs[name] + '</svg>');
}
export function InfoIcon() {
  return <Image src={glyph("Info", colors.muted)} style={{ width: 14, height: 14 }} />;
}

// DSH Tag.module.css: success/info 10%, warning 12%, neutral module fill.
const palette = () => ({
  success: ["#22c55e", "#22c55e1a"],
  info: isDark() ? ["#7aaaff", "#7aaaff1a"] : ["#4176e6", "#4176e61a"],
  warning: ["#f59e0b", "#f59e0b1f"],
  neutral: isDark() ? ["#cfd3d6", "#353638"] : ["#61666b", "#f5f6f7"],
});
export function AbilityIcon(p: { name: keyof typeof glyphs; tone: keyof ReturnType<typeof palette>; label: string }) {
  const pair = () => palette()[p.tone];
  return <View tooltip={<Tip label={p.label} placement="top" />} accessibilityLabel={p.label}
    style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: pair()[1] }}>
    <Image src={glyph(p.name, pair()[0])} style={{ width: 12, height: 12 }} />
  </View>;
}
