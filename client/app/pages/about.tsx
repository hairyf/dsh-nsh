import { appInfo, fontScale, signal, View } from "nsh";
import { Button, Card, density, type IconName } from "../../components/gallery-ui";
import { projectUrl, releasesUrl } from "../../shared/app-releases";
import type { SettingsSection } from "../features/sessions/settings-sidebar";
import { openProjectLink, UpdateAction } from "../shell/app-update";
import { appUpdate, type UpdateState } from "../shell/update-state";
import { Actions, Entry, Note, Page, type PageProps, SwitchEntry, translator } from "./layout";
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
  const updateDisabled = () => !update.loaded() || update.saving() || update.busy();
  const width = signal(0);
  const columns = () => width() >= 640 && fontScale() < 1.5;
  const credits = () => t("致谢", "Credits");
  const licenses = () => t("第三方许可证", "Third-party licenses");
  const version = appInfo().version ?? t("开发版", "Development build");
  const project = (): Link[] => [
    {
      icon: "code",
      label: t("源代码", "Source code"),
      url: projectUrl + "/tree/main",
    },
    {
      icon: "globe",
      label: t("项目主页", "Project homepage"),
      url: projectUrl,
    },
    {
      icon: "diagnostics",
      label: t("问题反馈", "Report an issue"),
      url: projectUrl + "/issues",
    },
    {
      icon: "lists",
      label: t("文档", "Documentation"),
      url: projectUrl + (zh() ? "/blob/main/README.zh.md#文档" : "#documentation"),
    },
  ];
  const openSource = (): Link[] => [
    {
      icon: "person",
      label: t("贡献指南", "Contributing"),
      url: projectUrl + (zh() ? "/blob/main/README.zh.md#开发" : "#development"),
    },
    {
      icon: "star",
      label: credits(),
      section: "about-credits",
    },
    {
      icon: "document",
      label: t("AGPL-3.0 许可证", "AGPL-3.0 license"),
      url: projectUrl + "/blob/main/LICENSE",
    },
    {
      icon: "file",
      label: licenses(),
      section: "about-licenses",
    },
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
        title={group.title}
        style={p.section() === "about" && columns() ? { flex: 1 } : undefined}
      >
        <View>
          <Each of={group.items} key={(item) => item.label}>
            {(item) => {
              const open = () => {
                const link = item();
                if ("section" in link) p.select(link.section);
                else void openProjectLink(link.url, zh());
              };
              return (
                <Entry
                  icon={item().icon}
                  title={item().label}
                  detail={item().detail}
                  external={"url" in item()}
                  onPress={open}
                />
              );
            }}
          </Each>
        </View>
      </Card>
    );
  }
  return (
    <>
      <If when={p.section() === "about"}>
        <Page id="about" compact={p.compact} title="DSH NSH" subtitle={version}>
          <Note
            text={t(
              "面向本地与远程会话的原生 DeepSeek Harness 客户端",
              "A native DeepSeek Harness client for local and remote sessions.",
            )}
          />
          <Actions>
            <UpdateAction settings zh={zh()} update={update} />
            <Button
              variant="ghost"
              label={t("更新日志", "Changelog")}
              onPress={() => void openProjectLink(releasesUrl, zh())}
            />
          </Actions>
          <Card>
            <View>
              <SwitchEntry
                icon="reload"
                testID="update-automatic"
                title={t("自动检查更新", "Check automatically")}
                checked={update.preferences().automatic}
                disabled={updateDisabled()}
                change={(automatic) => void update.configure({ automatic })}
              />
              <SwitchEntry
                icon="layers"
                testID="update-preview"
                title={t("内部测试版", "Preview releases")}
                checked={update.preferences().preview}
                disabled={updateDisabled()}
                change={(preview) => void update.configure({ preview })}
              />
            </View>
          </Card>
          <View
            style={{ flexDirection: columns() ? "row" : "column", gap: columns() ? 16 : 24 }}
            onLayout={({ bounds }) => width.set(bounds.size.width)}
          >
            <Links title={t("项目", "Project")} items={project()} />
            <Links title={t("开源", "Open source")} items={openSource()} />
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
            label={p.section().startsWith("about-license:") ? licenses() : t("关于", "About")}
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
                  detail: "GitHub · hairyf/dsh-nsh",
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
