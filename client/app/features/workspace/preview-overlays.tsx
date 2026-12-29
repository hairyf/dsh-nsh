import { computed, View } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { getActiveAppPlugins } from "../../../inject/app";

interface Size {
  width: number;
  height: number;
}

export interface PreviewOverlay {
  key: string;
  data: unknown;
  frameRate: number;
  rect?: Size & { x: number; y: number };
}

function validSize(size: Size) {
  return Number.isFinite(size.width) && size.width > 0 && Number.isFinite(size.height) && size.height > 0;
}

/** Mount over the preview's content bounds. Transient windows move relative to the captured document. */
export function PreviewOverlays(props: {
  store: DshStore;
  source: Size;
  overlays?: readonly PreviewOverlay[];
}) {
  const { store } = props;
  const providers = computed(() =>
    getActiveAppPlugins(store, "app.preview.overlay").filter(
      (p) => p.previewOverlay?.visible?.(store) !== false,
    ),
  );
  const layers = computed(() => {
    const source = props.source;
    if (!store.engineReady() || !validSize(source)) return [];
    return (props.overlays ?? []).flatMap(layer => {
      const provider = providers().find(p => p.previewOverlay?.key === layer.key);
      const rect = layer.rect ?? { ...source, x: 0, y: 0 };
      if (!provider?.previewOverlay || !validSize(rect) || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) return [];
      return [{
        id: JSON.stringify([store.deviceScope(), store.runtime().dshPid, provider.meta.id, layer.key]),
        render: provider.previewOverlay.render, layer, rect,
        left: rect.x / source.width, top: rect.y / source.height,
        width: rect.width / source.width, height: rect.height / source.height,
      }];
    });
  });
  return (
    <Each of={layers()} key={item => item.id}>{item => {
      const Render = item().render;
      return (
        <View accessibilityElementsHidden style={{
          position: "absolute", overflow: "hidden", pointerEvents: "none",
          left: `${item().left * 100}%`, top: `${item().top * 100}%`,
          width: `${item().width * 100}%`, height: `${item().height * 100}%`,
        }}>
          <Render data={item().layer.data} frameRate={item().layer.frameRate}
            width={item().rect.width} height={item().rect.height} />
        </View>
      );
    }}</Each>
  );
}
