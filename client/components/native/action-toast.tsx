import { cleanup, Overlay, platform, reduceMotion, safeArea, signal, Text, type JSX } from "nsh";
import { Button as BaseButton, Toast, type ToastEntry, ToastManager, ToastStack } from "nsh/base";
import { Button, colors, radius, toastCloseLook, toastLook, toastTitle } from "../gallery-ui";
import { LucideIcon } from "../gallery-ui/toast-icons";

// Keep the manager above the drawer's overlay so reparenting the stack never
// resets the timeout of an undo action. Follow the NSH Gallery toast lifecycle.
export function createActionToasts() {
  const manager = new ToastManager(reduceMotion() ? { duration: 0, exitDuration: 0 } : undefined);
  const shown = signal<ToastEntry[]>([]);
  let ticking: ReturnType<typeof setInterval> | undefined;
  let paused = false;
  let mounted = true;
  function sync() {
    shown.set(manager.visible(3));
    if (manager.isEmpty()) {
      clearInterval(ticking);
      ticking = undefined;
      paused = false;
    }
  }
  function tick() {
    if (manager.advance(paused).changed) sync();
  }
  function push(id: string, owner: string) {
    if (!mounted) return;
    manager.push(id, owner, { timeout: 5000 });
    sync();
    ticking ??= setInterval(tick, 50);
  }
  function dismiss(id: string) {
    if (!manager.dismiss(id)) return false;
    sync();
    return true;
  }
  cleanup(() => {
    mounted = false;
    clearInterval(ticking);
    manager.dispose();
  });
  return { shown, push, dismiss, pause: (value: boolean) => (paused = value) };
}

export function ActionToastStack(props: {
  toasts: ReturnType<typeof createActionToasts>;
  testID: string;
  icon: () => JSX.Element;
  topInset: number;
  title: string;
  width: number;
  action: string;
  close: string;
  onAction: (entry: ToastEntry) => void;
}) {
  const pointer = platform.desktop;
  const { shown, pause, dismiss } = props.toasts;
  const height = signal(pointer ? 42 : 56);
  cleanup(() => pause(false));
  return (
    <Overlay
      style={{
        pointerEvents: "box-none",
        left: 0,
        right: 0,
        top: 0,
        paddingTop: Math.max(safeArea().top, props.topInset) + (pointer ? 12 : 8),
        paddingLeft: safeArea().left + 12,
        paddingRight: safeArea().right + 12,
        alignItems: "center",
      }}
    >
      <ToastStack
        testID={props.testID + "-stack"}
        placement="topCenter"
        style={{ width: pointer ? props.width : props.width + 44, maxWidth: "100%" }}
        motion={{
          collapsedPeek: height() + 8,
          collapsedScaleStep: 0,
          expandedGap: 8,
          duration: reduceMotion() ? 0 : 300,
        }}
        onCancel={() => {
          const newest = shown().findLast((entry) => entry.status !== "ending");
          if (newest) dismiss(newest.id);
        }}
        onExpandedChange={({ expanded }) => pause(expanded)}
      >
        <Each of={shown()} key={(entry) => entry.id}>
          {(entry) => (
            <Toast
              testID={props.testID}
              role="status"
              accessibilityLabel={props.title}
              transitionStatus={entry().status}
              class="transition-all duration-200 ease-out motion-reduce:transition-none"
              startingClass={reduceMotion() ? undefined : "opacity-0 -translate-y-4"}
              endingClass="opacity-0 scale-95"
              swipingClass="transition-none"
              onLayout={({ bounds }) => height.set(bounds.size.height)}
              swipeDirection="up"
              onDismissRequest={() => dismiss(entry().id)}
              style={{
                ...toastLook(),
                pointerEvents: entry().status === "ending" ? "none" : "auto",
                backgroundColor: colors.raised,
                borderRadius: radius.md,
                paddingVertical: 8,
                paddingLeft: 16,
                paddingRight: 8,
                gap: 10,
              }}
            >
              {props.icon()}
              <Text style={{ ...toastTitle(), flex: 1, minWidth: 0 }}>{props.title}</Text>
              <Button
                testID={props.testID + "-action-" + entry().id}
                size="small"
                label={props.action}
                onPress={() => {
                  if (dismiss(entry().id)) props.onAction(entry());
                }}
              />
              <BaseButton
                testID={props.testID + "-close-" + entry().id}
                accessibilityLabel={props.close}
                onPress={() => dismiss(entry().id)}
                hitSlop={pointer ? undefined : 10}
                {...toastCloseLook()}
              >
                <LucideIcon name="x" size={14} tint={colors.text} />
              </BaseButton>
            </Toast>
          )}
        </Each>
      </ToastStack>
    </Overlay>
  );
}
