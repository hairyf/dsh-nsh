/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/page.tsx */
import { View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshChannel } from "../../../apis";
import { Empty } from "../../../components/empty";
import { ArrowLeftIcon } from "../../../components/icons";
import { Button, colors } from "../../../components/primitives";
import { channelKindOf, CHANNELS } from "../../../config/channels";
import { keys } from "../../../config/query-keys";
import { useActions, useStore } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import type { ChatChannelId } from "../../../types/chat";
import { ChatDetail } from "./components/chat";
import { DsBotDetail } from "./components/ds-bot";
import { GitDetail } from "./components/git";

export function ChannelDetail() {
  const { t } = useTranslation();
  const { go } = useActions();
  const selected = () => useStore(state => state.channel.selected);
  const channels = createQuery(() => ({
    queryKey: keys.channel,
    queryFn: () => getApiSupermeshChannel(),
  }));

  const category = () => {
    const id = selected();
    if (!id) return null;
    const matched = channels.data?.find(item => item.id === id);
    return matched?.category ?? CHANNELS[channelKindOf(id)].category;
  };

  return (
    <View style={{ minWidth: 0, gap: 20, paddingBottom: 40 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Button
          size="small"
          variant="ghost"
          icon="back"
          label={t("channelBack")}
          onPress={() => go("channel")}
        />
      </View>

      <If when={Boolean(selected() && category())} else={<Empty compact title={t("channelMissing")} />}>
        <Each of={selected() ? [selected()!] : []} key={id => id}>
          {id => (
            <If when={category() === "git"} else={
              <If when={category() === "bot"} else={
                <ChatDetail kind={id() as ChatChannelId} />
              }>
                <DsBotDetail channelId={id()} />
              </If>
            }>
              <GitDetail channelId={id()} />
            </If>
          )}
        </Each>
      </If>
    </View>
  );
}
