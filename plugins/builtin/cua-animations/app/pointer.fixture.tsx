import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata } from "../meta";
import * as plugin from "../apply";
import { colorScheme, mount, signal, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../../../client/shared/app-store";
import {
  PreviewOverlays,
  type PreviewOverlay,
} from "../../../../client/app/features/workspace/preview-overlays";
import { cuaAnimationsMeta as meta } from "../meta";

mount(() => {
  let sequence = 0;
  const action = signal<unknown>(null);
  const width = signal(800);
  const target = signal<PreviewOverlay["rect"]>(undefined);
  const enabled = signal(true);
  const online = signal(true);
  const row = { rowId: meta.hostRowId, moduleName: meta.packageName, entryId: "include:ui-cua" };
  const animation = { rowId: "cua-animations", moduleName: "@deepseek-ai/dsh-cua-animations", entryId: "include:cua-animations" };
  const store = {
    engineReady: online, runtime: () => ({ dshPid: 1 }), deviceScope: () => "test",
    management: {
      bundles: () => [{ name: meta.embeddedIn, enabled: true, installed: false, rows: [row, animation] }],
      plugins: () => [{ ...row, enabled: true, fiberPhase: "active" }, { ...animation, enabled: enabled(), fiberPhase: "active" }],
    },
  } as unknown as DshStore;
  startBuiltins(store, [{ metadata, ...plugin }]);
  const move = (x: number) => target.set({ x, y: 60, width: 640, height: 400 });
  const show = (extra = {}) =>
    action.set({
      sequence: ++sequence,
      startedAt: Date.now(),
      clicks: 1,
      holdMs: 0,
      reducedMotion: false,
      fromX: 80,
      fromY: 60,
      x: 280,
      y: 160,
      toX: 600,
      toY: 320,
      travelMs: 300,
      dragMs: 500,
      ...extra,
    });
  return (
    <View style={{ flex: 1, backgroundColor: colorScheme() === "dark" ? "#111111" : "#ffffff" }}>
      <View testID="preview" style={{ flex: 1, overflow: "hidden" }}>
        <Button testID="drag" onPress={() => show()} style={{ flex: 1 }} />
        <PreviewOverlays store={store} source={target() ? { width: 720, height: 560 } : { width: width(), height: 400 }}
          overlays={[
            { key: "unknown", data: action(), frameRate: 15 },
            { key: "cua-pointer", data: action(), frameRate: 15, rect: target() },
          ]} />
      </View>
      <View style={{ flexDirection: "row", height: 40 }}>
        <Button testID="static" onPress={() => show({ reducedMotion: true })} style={{ flex: 1 }} />
        <Button
          testID="double"
          onPress={() => show({ clicks: 2, toX: 280, toY: 160 })}
          style={{ flex: 1 }}
        />
        <Button
          testID="late"
          onPress={() => show({ startedAt: Date.now() - 825 })}
          style={{ flex: 1 }}
        />
        <Button testID="resize" onPress={() => width.set(640)} style={{ flex: 1 }} />
        <Button testID="clear" onPress={() => action.set(null)} style={{ flex: 1 }} />
        <Button testID="invalid" onPress={() => show({ travelMs: -1 })} style={{ flex: 1 }} />
        <Button testID="start" onPress={() => move(40)} style={{ flex: 1 }} />
        <Button testID="move" onPress={() => move(110)} style={{ flex: 1 }} />
        <Button testID="toggle" onPress={() => enabled.set(!enabled())} style={{ flex: 1 }} />
        <Button testID="disconnect" onPress={() => online.set(false)} style={{ flex: 1 }} />
      </View>
    </View>
  );
});
