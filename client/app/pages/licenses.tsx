import { signal, Text, Scroll, View } from "nsh";
import { Button as NativeButton } from "nsh/base";
import gallery from "../../components/gallery-ui/LICENSE-APACHE?url";
import icons from "../../components/gallery-ui/LICENSE-LUCIDE?url";
import providers from "../features/providers/brand-NOTICES.txt?url";
import host from "../../../runtime/agent-host/LICENSE?url";
import {
  Button,
  Card,
  colors,
  density,
  Icon,
  listRow,
  RowDivider,
  RowLabel,
  Spinner,
} from "../../components/gallery-ui";
import type { SettingsSection } from "../features/sessions/settings-sidebar";
import { pageTop, Note, type PageProps, translator } from "./layout";

const files = [
  { name: "NSH Gallery", url: gallery },
  { name: "Lucide & Feather", url: icons },
  { name: "LobeHub / dsh-tauri", url: providers },
  { name: "dsh-Go agent host", url: host },
  { name: "ZCode", url: gallery },
];

export function Licenses(
  p: PageProps & {
    title: string;
    version: string;
    section: () => SettingsSection;
    select: (section: SettingsSection) => void;
  },
) {
  const t = translator(p.store);
  const selected = signal(0);
  const detail = () => p.section().startsWith("about-license:");
  const index = () => (detail() ? Number(p.section().split(":")[1]) : selected());
  function choose(i: number) {
    selected.set(i);
    if (p.compact || detail()) p.select(`about-license:${i}`);
  }
  function LicenseText(props: { file: (typeof files)[number] }) {
    const text = signal("");
    const failed = signal(false);
    async function load() {
      failed.set(false);
      try {
        const response = await fetch(props.file.url);
        if (!response.ok) throw Error(String(response.status));
        text.set((await response.text()).replace(/^[ \t]+/gm, "").trim());
      } catch {
        failed.set(true);
      }
    }
    void load();
    return (
      <Scroll
        testID="license-text"
        smoothWheel
        fadingEdgeLength={20}
        style={{ flex: 1 }}
        contentStyle={{ gap: 12, paddingRight: 8, paddingBottom: 32 }}
      >
        <Text style={{ fontSize: 18, fontWeight: "600", color: colors.text }}>
          {props.file.name}
        </Text>
        <If
          when={failed()}
          else={
            <If when={!!text()} else={<Spinner size={18} tint={colors.muted} />}>
              <View selectable>
                <Text style={{ fontSize: 14, lineHeight: 21, color: colors.text }}>{text()}</Text>
              </View>
            </If>
          }
        >
          <Note error text={t("无法读取许可证", "Could not read license")} />
          <Button variant="secondary" label={t("重试", "Retry")} onPress={() => void load()} />
        </If>
      </Scroll>
    );
  }
  return (
    <View
      testID="app-about-licenses-page"
      style={{
        flex: 1,
        width: "100%",
        maxWidth: 804,
        alignSelf: "center",
        paddingHorizontal: p.compact ? 16 : 24,
        paddingTop: pageTop(p.compact ? 18 : 36),
        paddingBottom: 16,
        gap: 20,
      }}
    >
      <Text style={{ fontSize: p.compact ? 23 : 27, fontWeight: "600", color: colors.text }}>
        {p.title}
      </Text>
      <View style={{ flex: 1, flexDirection: "row", gap: 16 }}>
        <If when={!p.compact || !detail()}>
          <Scroll
            style={p.compact ? { flex: 1 } : { width: 246 }}
            contentStyle={{ gap: density.gap }}
          >
            <Note text={"DSH NSH " + p.version} />
            <Card flush>
              <View style={{ paddingHorizontal: density.pad }}>
                <Each of={files} key={(file) => file.name}>
                  {(file, i) => (
                    <NativeButton
                      {...listRow({ first: i() === 0 })}
                      testID={"license-" + i()}
                      selected={!p.compact && index() === i()}
                      onPress={() => choose(i())}
                    >
                      <RowDivider show={i() > 0} />
                      <RowLabel label={file().name} strong={!p.compact && index() === i()} />
                      <If when={p.compact || index() === i()}>
                        <Icon
                          name={p.compact ? "chevron" : "check"}
                          size={16}
                          tint={colors.accent}
                        />
                      </If>
                    </NativeButton>
                  )}
                </Each>
              </View>
            </Card>
          </Scroll>
        </If>
        <If when={!p.compact || detail()}>
          <Each of={[files[index()]]} key={(file) => file.name}>
            {(file) => <LicenseText file={file()} />}
          </Each>
        </If>
      </View>
    </View>
  );
}
