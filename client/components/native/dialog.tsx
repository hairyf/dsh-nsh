import { split, type ViewStyle } from "nsh";
import { Dialog as NativeDialog, type DialogProps } from "nsh/base";
import { interfaceScale, viewport } from "./zoom";

// A dialog gets its own native root, outside the transformed workspace.
// Keep the backdrop in window coordinates and scale only the popup.
function popupStyle(style: ViewStyle): ViewStyle {
  const scale = interfaceScale();
  if (scale === 1) return style;
  const { width, height } = viewport();
  if (style.flex === 1) {
    return { ...style, flex: "none", width, height, scale, transformOrigin: "top left" };
  }
  const limit = (size: ViewStyle["maxWidth"], available: number) => {
    if (typeof size === "string") return (available * parseFloat(size)) / 100;
    return Math.min(size ?? available, available);
  };
  return {
    ...style,
    scale,
    transformOrigin: style.marginTop ? "top center" : "center",
    maxWidth: limit(style.maxWidth, width),
    maxHeight: limit(style.maxHeight, height),
  };
}

export function Dialog(props: Omit<DialogProps, "style"> & { style: ViewStyle }) {
  const [own, rest] = split(props, ["style", "children"]);
  return (
    <NativeDialog {...rest} style={popupStyle(own.style)}>
      {own.children}
    </NativeDialog>
  );
}
