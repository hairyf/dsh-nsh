import { host, mount, signal, Text, View } from "nsh";
import { Button } from "../../../../../client/components/gallery-ui";
import type { DshStore } from "../../../../../client/shared/app-store";
import { BotNews, newsSettings } from "../../app/news";
import type { Team } from "../../shared/api";

mount(() => {
  const local = host.params.local === true;
  const version = "0.5.0-alpha.5";
  const scope = local ? '["local",null,"nsh"]' : "phone";
  const team = {
    bots: [],
    revision: 0,
    releaseNotes: local ? { current: version, pending: [version] } : null,
  };
  const settings = signal(false);
  const destination = signal("");
  const calls = signal<string[]>([]);
  const notice = {
    id: "local-1",
    locales: { en: { title: "Desktop bulletin", body: "Desktop news" } },
  };
  let pending = [notice];
  const store = {
    deviceScope: () => scope,
    settings: () => ({ lang: "en" }),
    management: { bundles: () => [{ name: "ds-bot", version }] },
    requestAsync: async (_method: string, request: { body: { endpoint: string } }) => {
      const endpoint = request.body.endpoint;
      calls.set([...calls(), endpoint]);
      if (endpoint === "release-notes-claim")
        return { ok: true, value: { claimed: true, version } };
      if (endpoint === "announcement-dismiss") pending = [];
      return {
        ok: true,
        value: { enabled: true, effectiveEnabled: true, active: [notice], pending },
      };
    },
  } as unknown as DshStore;
  const t = (_zh: string, en: string) => en;
  const Settings = newsSettings(t)[0].render;
  return (
    <View style={{ flex: 1 }}>
      <Button label="Settings" onPress={() => settings.set(true)} />
      <Text testID="events">{calls().join(",")}</Text>
      <Text>{destination()}</Text>
      <BotNews
        store={store}
        team={team as Team}
        scope={scope}
        t={t}
        suspended={settings()}
        openSettings={() => destination.set("intent")}
        openPlugins={() => destination.set("plugins")}
      />
      <If when={settings()}>
        <Settings
          store={store}
          compact={false}
          select={destination.set}
          navigate={(page) => destination.set(page)}
          back={() => settings.set(false)}
        />
      </If>
    </View>
  );
});
