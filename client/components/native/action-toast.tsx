import { cleanup, Overlay, platform, safeArea, Text, type JSX } from "nsh";
import { Button as BaseButton, Toast, ToastStack } from "nsh/base";
import { Button, colors, radius, toastCloseLook, toastLook, toastTitle } from "../gallery-ui";
import { LucideIcon } from "../gallery-ui/toast-icons";

/** A single, short-lived action at the top of the current window. */
export function ActionToast(props: {
  testID: string;
  icon: JSX.Element;
  topInset: number;
  title: string;
  width: number;
  action: string;
  close: string;
  onAction: () => void;
  onDismiss: () => void;
}) {
  const pointer = platform.desktop;
  let timer = setTimeout(props.onDismiss, 5000);
  cleanup(() => clearTimeout(timer));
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
        placement="topCenter"
        style={{ width: pointer ? props.width : props.width + 44, maxWidth: "100%" }}
        onCancel={props.onDismiss}
        onExpandedChange={({ expanded }) => {
          clearTimeout(timer);
          if (!expanded) timer = setTimeout(props.onDismiss, 5000);
        }}
      >
        <Toast
          testID={props.testID}
          role="status"
          accessibilityLabel={props.title}
          swipeDirection="up"
          onDismissRequest={props.onDismiss}
          style={{
            ...toastLook(),
            backgroundColor: colors.raised,
            borderRadius: radius.md,
            paddingVertical: 8,
            paddingLeft: 16,
            paddingRight: 8,
            gap: 10,
          }}
        >
          {props.icon}
          <Text style={{ ...toastTitle(), flex: 1, minWidth: 0 }}>{props.title}</Text>
          <Button size="small" label={props.action} onPress={props.onAction} />
          <BaseButton
            accessibilityLabel={props.close}
            onPress={props.onDismiss}
            hitSlop={pointer ? undefined : 10}
            {...toastCloseLook()}
          >
            <LucideIcon name="x" size={14} tint={colors.text} />
          </BaseButton>
        </Toast>
      </ToastStack>
    </Overlay>
  );
}
