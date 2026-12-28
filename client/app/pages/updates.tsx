import { View } from "nsh";
import { Card } from "../../components/gallery-ui";
import { appUpdate, type UpdateState } from "../shell/update-state";
import { Page, type PageProps, SwitchEntry, translator } from "./layout";

export function UpdatesPage(p: PageProps & { update?: UpdateState }) {
  const t = translator(p.store);
  const update = p.update ?? appUpdate;
  const disabled = () => !update.loaded() || update.saving() || update.busy();
  return (
    <Page id="updates" compact={p.compact} title={t("更新", "Updates")}>
      <Card>
        <View>
          <SwitchEntry
            icon="reload"
            testID="update-automatic"
            title={t("自动检查更新", "Check automatically")}
            checked={update.preferences().automatic}
            disabled={disabled()}
            change={(automatic) => void update.configure({ automatic })}
          />
          <SwitchEntry
            icon="layers"
            testID="update-preview"
            title={t("内部测试版", "Preview releases")}
            checked={update.preferences().preview}
            disabled={disabled()}
            change={(preview) => void update.configure({ preview })}
          />
        </View>
      </Card>
    </Page>
  );
}
