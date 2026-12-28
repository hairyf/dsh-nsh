import { appInfo, fontScale, signal, Text, View } from "nsh";
import { Button as NativeButton, Switch } from "nsh/base";
import {
  Badge,
  Button,
  Card,
  colors,
  density,
  plainRow,
  Icon,
  IconTile,
  type IconName,
  listRow,
  RowDivider,
  RowLabel,
  switchLook,
} from "../../components/gallery-ui";
import { projectUrl, releasesUrl } from "../../shared/app-releases";
import type { SettingsSection } from "../features/sessions/settings-sidebar";
import { openProjectLink, UpdateAction } from "../shell/app-update";
import { appUpdate, type UpdateState } from "../shell/update-state";
import { Actions, Page, type PageProps, translator } from "./layout";
import { Licenses } from "./licenses";

type Link = { icon: IconName; label: string; detail?: string } & (
  | { url: string }
  | { section: "about-licenses" | "about-credits" }
);
type AboutProps = PageProps & {
  section: () => SettingsSection;
  select: (section: SettingsSection) => void;
  back: () => void;
  update?: UpdateState;
};

export function AboutPage(p: AboutProps) {
  const t = translator(p.store);
  const zh = () => p.store.settings().lang === "zh-CN";
  const update = p.update ?? appUpdate;
  const width = signal(0);
  const columns = () => width() >= 640 && fontScale() < 1.5;
  const about = () => t("关于 DSH NSH", "About DSH NSH");
  const credits = () => t("致谢", "Credits");
  const licenses = () => t("第三方许可证", "Third-party licenses");
  const version = appInfo().version ?? t("开发版", "Development build");
  const project = (): Link[] => [
    { icon: "code", label: t("源代码", "Source code"), url: projectUrl + "/tree/main" },
    { icon: "diagnostics", label: t("问题反馈", "Report an issue"), url: projectUrl + "/issues" },
    {
      icon: "person",
      label: t("贡献指南", "Contributing"),
      url: projectUrl + (zh() ? "/blob/main/README.zh.md#开发" : "#development"),
    },
  ];
  const openSource = (): Link[] => [
    { icon: "heart", label: credits(), section: "about-credits" },
    {
      icon: "document",
      label: t("AGPL-3.0 许可证", "AGPL-3.0 license"),
      url: projectUrl + "/blob/main/LICENSE",
    },
    { icon: "file", label: licenses(), section: "about-licenses" },
  ];
  const projects = (): Link[] => [
    {
      icon: "terminal",
      label: "DeepSeek Harness",
      detail: t("会话引擎", "Session engine"),
      url: "https://github.com/deepseek-ai/deepseek-harness",
    },
    {
      icon: "components",
      label: "NSH",
      detail: t("原生应用框架", "Native app framework"),
      url: "https://github.com/longbridge/nsh",
    },
    {
      icon: "mobile",
      label: "DSH Go",
      detail: t("应用界面参考", "App interface"),
      url: "https://github.com/ccch1mneyyy/dsh-Go",
    },
    {
      icon: "terminal",
      label: "dsh-TUI",
      detail: t("终端界面参考", "Terminal interface"),
      url: "https://github.com/ccch1mneyyy/dsh-TUI",
    },
    {
      icon: "download",
      label: "Kazumi",
      detail: t("关于页与更新体验参考", "About and update experience"),
      url: "https://github.com/Predidit/Kazumi",
    },
  ];
  function Links(group: { title: string; items: Link[] }) {
    return (
      <Card
        flush
        title={group.title}
        style={p.section() === "about" && columns() ? { flex: 1 } : undefined}
      >
        <View style={{ paddingHorizontal: density.pad }}>
          <Each of={group.items} key={(item) => item.label}>
            {(item, index) => {
              const open = () => {
                const link = item();
                if ("section" in link) p.select(link.section);
                else void openProjectLink(link.url, zh());
              };
              return (
                <NativeButton
                  {...listRow({ first: index() === 0 })}
                  accessibilityLabel={item().label}
                  onPress={open}
                >
                  <RowDivider show={index() > 0} />
                  <IconTile name={item().icon} size={24} tint={colors.accent} />
                  <RowLabel label={item().label} detail={item().detail} />
                  <Icon
                    name={"section" in item() ? "chevron" : "external"}
                    size={16}
                    tint={colors.muted}
                  />
                </NativeButton>
              );
            }}
          </Each>
        </View>
      </Card>
    );
  }
  function UpdateSwitch(s: { name: "automatic" | "preview"; label: string }) {
    const checked = () => update.preferences()[s.name];
    const disabled = () => !update.loaded() || update.saving() || update.busy();
    return (
      <Switch
        {...listRow({
          disabled,
          style: { flexDirection: "row-reverse" },
        })}
        {...switchLook(checked)}
        testID={"update-" + s.name}
        checked={checked()}
        disabled={disabled()}
        accessibilityLabel={s.label}
        onChange={({ checked }) => void update.configure({ [s.name]: checked })}
      >
        <RowDivider show />
        <RowLabel label={s.label} />
      </Switch>
    );
  }
  return (
    <>
      <If when={p.section() === "about"}>
        <Page
          id="about"
          compact={p.compact}
          title={about()}
          subtitle={t(
            "面向本地与远程会话的原生 DeepSeek Harness 客户端",
            "A native DeepSeek Harness client for local and remote sessions.",
          )}
        >
          <View
            style={{ gap: density.gap }}
            onLayout={({ bounds }) => width.set(bounds.size.width)}
          >
            <Card flush title={t("应用更新", "App updates")}>
              <View style={{ paddingHorizontal: density.pad }}>
                <View
                  style={{
                    ...plainRow({ first: true }),
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                  }}
                >
                  <Actions>
                    <Text style={{ fontSize: 14, color: colors.text }}>
                      {t("当前版本", "Current version")}
                    </Text>
                    <Badge label={version} />
                  </Actions>
                  <Actions>
                    <UpdateAction settings zh={zh()} update={update} />
                    <Button
                      variant="ghost"
                      label={t("更新日志", "Changelog")}
                      onPress={() => void openProjectLink(releasesUrl, zh())}
                    />
                  </Actions>
                </View>
                <UpdateSwitch name="automatic" label={t("自动检查更新", "Check automatically")} />
                <UpdateSwitch name="preview" label={t("内部测试版", "Preview releases")} />
              </View>
            </Card>
            <View style={{ flexDirection: columns() ? "row" : "column", gap: density.gap }}>
              <Links title={t("项目", "Project")} items={project()} />
              <Links title={t("开源", "Open source")} items={openSource()} />
            </View>
          </View>
        </Page>
      </If>
      <If when={p.section() !== "about" && !p.compact}>
        <View
          style={{
            width: "100%",
            maxWidth: 804,
            alignSelf: "center",
            alignItems: "flex-start",
            paddingHorizontal: 12,
            paddingTop: 12,
          }}
        >
          <Button
            testID="about-back"
            icon="back"
            variant="ghost"
            label={p.section().startsWith("about-license:") ? licenses() : about()}
            onPress={p.back}
          />
        </View>
      </If>
      <If when={p.section() === "about-credits"}>
        <Page id="about-credits" compact={p.compact} title={credits()}>
          <View style={{ gap: density.gap }}>
            <Links
              title={t("项目", "Project")}
              items={[
                {
                  icon: "person",
                  label: t("贡献者", "Contributors"),
                  url: projectUrl + "/graphs/contributors",
                },
              ]}
            />
            <Links title={t("开源项目", "Open-source projects")} items={projects()} />
          </View>
        </Page>
      </If>
      <If when={p.section().startsWith("about-license")}>
        <Licenses {...p} title={licenses()} version={version} />
      </If>
    </>
  );
}
