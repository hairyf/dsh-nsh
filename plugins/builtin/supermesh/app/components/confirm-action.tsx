import { Text } from "nsh";
import { useTranslation } from "../hooks/use-translation";
import { formatActionError } from "./action-error";
import { Button, Modal, smColor } from "./primitives";

export function ConfirmAction(p: {
  open: boolean;
  title: string;
  description: string;
  target?: string;
  dismiss: string;
  confirm: string;
  danger?: boolean;
  pending: boolean;
  disabled?: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      open={p.open}
      title={p.title}
      description={p.description}
      closeLabel={p.dismiss}
      onClose={() => {
        if (!p.pending) p.onClose();
      }}
      footer={
        <>
          <Button label={p.dismiss} variant="secondary" disabled={p.pending} onPress={p.onClose} />
          <Button
            testID="sm-confirm-action"
            label={p.confirm}
            variant={p.danger ? "danger" : "primary"}
            busy={p.pending}
            disabled={p.pending || p.disabled}
            onPress={p.onConfirm}
          />
        </>
      }
    >
      <If when={!!p.target}>
        <Text class="text-xs text-muted-foreground">{p.target}</Text>
      </If>
      <If when={!!p.error}>
        <Text class="text-xs" style={{ color: smColor("red") }}>
          {formatActionError(p.error, t)}
        </Text>
      </If>
    </Modal>
  );
}
