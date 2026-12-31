import type { JSX } from "nsh";
import { Button } from "nsh/base";
import { SettingsTrigger } from "../../../../../client/app/features/providers/controls";
import { ModelTrigger } from "../../../../../client/app/ui/conversation-trigger";
import { ChoiceDialog, WorkspacePicker, type DialogChoice } from "../../../../../client/app/ui/workspace-picker";
import type { Translate } from "../contracts";

export function DialogSelect(p: {
  t: Translate;
  id: string;
  label: string;
  accessibilityLabel?: string;
  settings?: boolean;
  folder?: boolean;
  search?: string;
  disabled: boolean;
  busy: boolean;
  open: boolean;
  show: () => void;
  close: () => void;
  outside?: () => void;
  items: DialogChoice[];
  select: (id: string) => void;
  footer?: () => JSX.Element;
}) {
  const Choices = p.folder ? WorkspacePicker : ChoiceDialog;
  return (
    <>
      <If
        when={p.settings}
        else={
          <ModelTrigger
            dock
            field
            testID={p.id}
            label={p.label}
            accessibilityLabel={p.accessibilityLabel ?? p.label}
            disabled={p.disabled || p.busy}
            onPress={p.show}
          />
        }
      >
        <Button
          testID={p.id}
          accessibilityLabel={p.accessibilityLabel ?? p.label}
          disabled={p.disabled || p.busy}
          onPress={p.show}
        >
          <SettingsTrigger title={p.label} />
        </Button>
      </If>
      <If when={p.open}>
        <Choices {...p} mode="folder" />
      </If>
    </>
  );
}
