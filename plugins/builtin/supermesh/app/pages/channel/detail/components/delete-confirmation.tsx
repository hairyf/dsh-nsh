/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/delete-confirmation.tsx */
import { Button, Modal } from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";

export function DeleteConfirmation(props: {
  open: boolean;
  deleting: boolean;
  botName?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const isBot = () => props.botName !== undefined;
  return (
    <Modal
      open={props.open}
      onClose={() => {
        if (!props.deleting) props.onClose();
      }}
      title={isBot() ? t("channelDsBotDeleteTitle", { name: props.botName ?? "" }) : t("channelDeleteTitle")}
      closeLabel={t("channelCancel")}
      description={t(isBot() ? "channelDsBotDeleteDescription" : "channelDeleteDescription")}
      footer={
        <>
          <Button variant="secondary" disabled={props.deleting} label={t("channelCancel")} onPress={props.onClose} />
          <Button
            variant="danger"
            busy={props.deleting}
            disabled={props.deleting}
            label={t(props.deleting ? "channelDeleting" : isBot() ? "channelDsBotDelete" : "channelChatClearCredentials")}
            onPress={props.onConfirm}
          />
        </>
      }
    />
  );
}
