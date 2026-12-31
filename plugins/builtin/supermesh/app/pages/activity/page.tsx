/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/activity/page.tsx */
import { View } from "nsh";
import { Segmented } from "../../components/primitives";
import { useActions, useStore } from "../../hooks/use-store";
import { useTranslation } from "../../hooks/use-translation";
import type { ActivitySubTab } from "../../store";
import { Chat } from "../chat/page";
import { Trigger } from "../trigger/page";

export function Activity() {
  const { t } = useTranslation();
  const subTab = () => useStore(state => state.activity.subTab);
  const { setActivitySubTab } = useActions();
  const tabs = (): readonly { value: ActivitySubTab; label: string }[] => [
    { value: "trigger", label: t("tabTriggers") },
    { value: "chat", label: t("tabChats") },
  ];

  return (
    <View style={{ minWidth: 0, gap: 20 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Segmented
          size="small"
          value={subTab()}
          onChange={setActivitySubTab}
          options={tabs()}
        />
      </View>
      <View style={{ minWidth: 0 }}>
        <If when={subTab() === "chat"} else={<Trigger />}>
          <Chat />
        </If>
      </View>
    </View>
  );
}
