import { cleanup, platform, safeArea, Scroll, signal, Text, View } from "nsh";
import { Progress } from "nsh/base";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  plainRow,
  progressLook,
  progressSweep,
  Segmented,
  Spinner,
} from "../../components/gallery-ui";
import { Markdown } from "../../components/longbridge/gallery-markdown";
import { Dialog } from "../../components/native/dialog";
import { modalEscape } from "../../components/native/modal-escape";
import type { InstalledSkill, MarketSkill, SkillSource } from "../../shared/contracts/rpc";
import { skillRepository, type SkillsState } from "../../shared/skills";
import { Tool } from "../features/sessions/controls";
import { showAppNotice } from "../ui/notice-toast";
import { Field, Note, type PageProps, Preference, translator } from "./layout";

export type SkillPanel =
  | { kind: "detail"; item: InstalledSkill }
  | { kind: "market"; item: MarketSkill }
  | { kind: "uninstall"; item: InstalledSkill }
  | { kind: "repository" }
  | { kind: "removeRepository"; url: string; names: string[] }
  | { kind: "sources" };

type Props = Pick<PageProps, "store"> & {
  state: SkillsState;
  panel: SkillPanel;
  close: () => void;
};

function skillBody(raw: string) {
  const source = raw.replace(/^\uFEFF/, "");
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source);
  if (!header) return source;

  // Horizontal rules can also surround prose. Only strip a leading metadata mapping.
  let hasKey = false;
  for (const line of header[1].split(/\r?\n/)) {
    if (!line || /^[ \t#]/.test(line)) continue;
    if (!/^[\w.-]+[ \t]*:/.test(line)) return source;
    hasKey = true;
  }
  return hasKey ? source.slice(header[0].length).replace(/^(?:[ \t]*\r?\n)+/, "") : source;
}

function skillSummary(item: InstalledSkill | MarketSkill, body: string) {
  const text = item.description?.trim() || ("whenToUse" in item && item.whenToUse?.trim()) || "";
  if (!text || text === item.name) return "";
  const firstParagraph = body.replace(/^# [^\n]+\r?\n\s*/, "").split(/\r?\n\s*\r?\n/, 1)[0];
  return firstParagraph.trim().replace(/\s+/g, " ") === text.replace(/\s+/g, " ") ? "" : text;
}

function SourceFields(
  p: Pick<Props, "store"> & { sources: SkillSource[]; change: (sources: SkillSource[]) => void },
) {
  const t = translator(p.store);
  const patch = (id: string, data: Partial<SkillSource>) =>
    p.change(p.sources.map((item) => (item.id === id ? { ...item, ...data } : item)));
  const add = () =>
    p.change([
      ...p.sources,
      { id: "market-" + Date.now(), provider: "skills-sh", name: "", url: "", enabled: true },
    ]);
  return (
    <View style={{ gap: 12 }}>
      <Each of={p.sources} key={(source) => source.id}>
        {(source, index) => (
          <View
            style={{
              ...plainRow({ first: index() === 0 }),
              flexDirection: "column",
              alignItems: "stretch",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <View style={{ flex: 1 }}>
                <Preference
                  label={t("启用来源", "Enable source")}
                  value={source().enabled}
                  change={(enabled) => patch(source().id, { enabled })}
                />
              </View>
              <Tool
                name="trash"
                label={t("移除来源", "Remove source")}
                onPress={() => p.change(p.sources.filter((item) => item.id !== source().id))}
              />
            </View>
            <Field
              testID={"skill-source-name-" + source().id}
              label={t("来源名称", "Source name")}
              value={source().name}
              change={(name) => patch(source().id, { name })}
            />
            <Field
              testID={"skill-source-url-" + source().id}
              label={t("地址", "URL")}
              hint="https://"
              value={source().url}
              change={(url) => patch(source().id, { url })}
            />
            <Segmented
              options={[
                { value: "skills-sh", label: "skills.sh" },
                { value: "skillhub", label: "SkillHub" },
              ]}
              value={source().provider}
              onChange={(provider: SkillSource["provider"]) => patch(source().id, { provider })}
            />
          </View>
        )}
      </Each>
      <Button
        testID="skill-source-add"
        variant="secondary"
        icon="plus"
        label={t("添加来源", "Add source")}
        onPress={add}
      />
    </View>
  );
}

function downloadSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 ** 2) return Number((bytes / 1024).toFixed(1)) + " KB";
  return Number((bytes / 1024 ** 2).toFixed(1)) + " MB";
}

function RepositoryProgress(p: Pick<Props, "store" | "state"> & { url: string }) {
  const t = translator(p.store);
  const progress = p.state.importProgress;
  const sweep = progressSweep();
  const started = Date.now();
  const seconds = signal(0);
  const timer = setInterval(() => seconds.set(Math.floor((Date.now() - started) / 1000)), 1000);
  cleanup(() => clearInterval(timer));

  const stage = () => {
    switch (progress().stage) {
      case "downloading":
        return t("正在下载…", "Downloading…");
      case "extracting":
        return t("正在解压…", "Extracting…");
      case "installing":
        return t("正在安装技能…", "Installing skills…");
      case "done":
        return t("正在刷新技能列表…", "Refreshing skills…");
      case "failed":
        return t("导入失败", "Import failed");
      default:
        return t("正在准备导入…", "Preparing import…");
    }
  };
  const amount = () => {
    const { stage, completed, total } = progress();
    if (stage === "downloading")
      return downloadSize(completed) + (total ? " / " + downloadSize(total) : "");
    if (stage !== "extracting" && stage !== "installing") return "";
    const count = total ? completed + " / " + total : String(completed);
    const unit = stage === "extracting" ? t(" 个文件", " files") : t(" 个技能", " skills");
    return count + unit;
  };
  const indeterminate = () => progress().stage !== "done" && !progress().total;
  const percent = () => {
    const { stage, completed, total } = progress();
    if (stage === "done") return 100;
    return total ? Math.min(100, Math.floor((completed * 100) / total)) : 0;
  };
  return (
    <View testID="skill-import-progress" style={{ gap: 8 }}>
      <Text style={{ ...dialogText(), numberOfLines: 2, textOverflow: "ellipsis" }}>{p.url}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ ...dialogText(), flex: 1 }}>{stage()}</Text>
        <If when={!indeterminate()}>
          <Text style={dialogText()}>{percent() + "%"}</Text>
        </If>
      </View>
      <Progress
        value={percent()}
        indeterminate={indeterminate()}
        onLayout={sweep.onLayout}
        {...progressLook(percent, { indeterminate, sweep })}
      />
      <Note text={[amount(), seconds() + t(" 秒", "s")].filter(Boolean).join(" · ")} />
    </View>
  );
}

export function SkillDialog(p: Props) {
  const t = translator(p.store);
  const s = p.state,
    panel = p.panel;
  const sources = signal<SkillSource[]>([]);
  const repository = signal("");
  const markdown = signal("");
  const loading = signal(false);
  const error = signal("");
  const removing = panel.kind === "uninstall" || panel.kind === "removeRepository";
  const importing = panel.kind === "repository";
  const fitContent = importing || panel.kind === "removeRepository";
  const card = platform.desktop || fitContent;
  const close = () => {
    if (!s.busy()) p.close();
  };
  const title = () => {
    switch (panel.kind) {
      case "sources":
        return t("市场源", "Market sources");
      case "repository":
        return t("导入仓库", "Import repository");
      case "removeRepository":
        return t("删除仓库", "Remove repository");
      case "uninstall":
        return t("卸载技能", "Uninstall skill");
      default:
        return panel.item.name;
    }
  };
  const action = () => {
    switch (panel.kind) {
      case "sources":
        return t("保存", "Save");
      case "repository":
        return s.actionError() ? t("重试", "Retry") : t("导入", "Import");
      case "removeRepository":
        return t("删除", "Remove");
      case "uninstall":
        return t("卸载", "Uninstall");
      case "market":
        return s.isInstalled(panel.item) ? "" : t("安装到用户", "Install to user");
      default:
        return "";
    }
  };
  let mounted = true;
  const current = () => mounted && s.current();
  cleanup(() => {
    mounted = false;
  });
  modalEscape(() => true, close);
  const load = async () => {
    if (loading() || !current()) return;
    loading.set(true);
    error.set("");
    try {
      if (panel.kind === "sources") {
        const rows = await s.sources();
        if (current()) sources.set(rows);
      } else if (
        panel.kind === "market" ||
        (panel.kind === "detail" &&
          s.local &&
          (panel.item.readable ?? panel.item.source !== "host"))
      ) {
        const result =
          panel.kind === "market"
            ? await s.marketDetail(panel.item.id)
            : await s.detail(panel.item.name);
        if (!result?.content?.trim()) throw new Error("skills/manifest-not-found");
        if (current()) markdown.set(skillBody(result.content));
      }
    } catch (e) {
      if (current()) error.set(s.errorText(e));
    } finally {
      if (current()) loading.set(false);
    }
  };
  void load();
  async function submit() {
    let ok = false;
    switch (panel.kind) {
      case "sources":
        ok = await s.saveSources(sources());
        break;
      case "repository":
        ok = await s.importRepository(repository().trim());
        if (ok)
          showAppNotice(t("已从仓库导入技能", "Skills imported from repository"), "", "success");
        break;
      case "uninstall":
        ok = await s.remove(panel.item);
        break;
      case "removeRepository":
        ok = await s.removeRepository(panel.url, panel.names);
        if (ok)
          showAppNotice(
            t("已删除本机仓库及其技能", "Local repository and skills removed"),
            skillRepository(panel.url)?.title ?? panel.url,
            "success",
          );
        break;
      case "market":
        ok = await s.install(panel.item);
        if (ok) showAppNotice(t("技能已安装", "Skill installed"), panel.item.name, "success");
        break;
    }
    if (ok && mounted) p.close();
  }

  return (
    <Dialog
      open
      closeOnEscape={!s.busy()}
      closeOnBackdropPress={!s.busy()}
      closeOnSwipe={!s.busy()}
      animation={card ? "fade" : "slide"}
      accessibilityLabel={title()}
      backdropStyle={card ? backdrop() : undefined}
      onOpenChange={({ open }) => {
        if (!open) close();
      }}
      style={
        card
          ? {
              margin: "auto",
              width: panel.kind === "uninstall" ? 410 : 580,
              maxWidth: "94%",
              height: fitContent ? undefined : removing ? 206 : 540,
              maxHeight: "90%",
            }
          : { flex: 1, width: "100%" }
      }
    >
      <View
        testID="skills-dialog"
        style={
          card
            ? { ...dialogCard(), flex: fitContent ? undefined : 1, maxHeight: "100%", minHeight: 0 }
            : {
                flex: 1,
                gap: 14,
                backgroundColor: colors.background,
                paddingTop: safeArea().top + 16,
                paddingBottom: safeArea().bottom + 16,
                paddingLeft: safeArea().left + 16,
                paddingRight: safeArea().right + 16,
              }
        }
      >
        <Text style={{ ...dialogTitle(), numberOfLines: 2 }}>{title()}</Text>
        <If
          when={loading()}
          else={
            <Scroll
              testID="skill-dialog-body"
              smoothWheel
              bounces={false}
              keyboardShouldPersistTaps="handled"
              style={fitContent ? { flexShrink: 1, minHeight: 0 } : { flex: 1, minHeight: 0 }}
              contentStyle={{ gap: 12 }}
            >
              <If when={error()}>
                <Note text={error()} error />
                <Button
                  testID="skill-dialog-retry"
                  icon="reload"
                  variant="secondary"
                  label={t("重试", "Retry")}
                  onPress={() => void load()}
                />
              </If>
              <If when={panel.kind === "sources" && !error()}>
                <SourceFields
                  store={p.store}
                  sources={sources()}
                  change={(rows) => sources.set(rows)}
                />
              </If>
              <If when={panel.kind === "repository"}>
                <If
                  when={!s.busy()}
                  else={<RepositoryProgress store={p.store} state={s} url={repository().trim()} />}
                >
                  <Field
                    testID="skill-repository-url"
                    label={t("公开 GitHub 仓库地址", "Public GitHub repository URL")}
                    hint="https://github.com/owner/repo"
                    value={repository()}
                    change={(value) => {
                      repository.set(value);
                      s.actionError.set("");
                    }}
                  />
                  <Note
                    text={t(
                      "也可以粘贴包含 SKILL.md 的仓库子目录链接。",
                      "You can also paste a link to a folder containing SKILL.md.",
                    )}
                  />
                </If>
              </If>
              <If when={panel.kind === "uninstall" ? panel.item.name : null}>
                {(name) => (
                  <Note
                    text={t(
                      "从用户目录卸载技能「" + name() + "」？",
                      "Uninstall “" + name() + "” from your user directory?",
                    )}
                  />
                )}
              </If>
              <If when={panel.kind === "removeRepository" ? panel : null}>
                {(repo) => (
                  <View style={{ gap: 12 }}>
                    <Note text={skillRepository(repo().url)?.title ?? repo().url} />
                    <Note
                      text={t(
                        "从本机删除该仓库，并卸载以下 " + repo().names.length + " 个技能？",
                        "Remove this repository from this device and uninstall " +
                          repo().names.length +
                          (repo().names.length === 1 ? " skill?" : " skills?"),
                      )}
                    />
                    <View testID="skill-repository-members" style={{ gap: 6 }}>
                      <Each of={repo().names} key={(name) => name}>
                        {(name) => (
                          <Text style={{ color: colors.text, fontSize: 14 }}>{name()}</Text>
                        )}
                      </Each>
                    </View>
                  </View>
                )}
              </If>
              <If when={panel.kind === "market" || panel.kind === "detail" ? panel.item : null}>
                {(item) => (
                  <View style={{ gap: 8 }}>
                    <If when={skillSummary(item(), markdown())}>
                      {(summary) => (
                        <Text
                          testID="skill-summary"
                          style={{ ...dialogText(), numberOfLines: 3, textOverflow: "ellipsis" }}
                        >
                          {summary()}
                        </Text>
                      )}
                    </If>
                    <If when={panel.kind === "market" ? panel.item : null}>
                      {(market) => (
                        <Note
                          text={[
                            market().marketName,
                            market().source,
                            market().installs > 0 &&
                              String(market().installs).replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
                                t(" 次安装", " installs"),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        />
                      )}
                    </If>
                    <If when={markdown()}>
                      <View testID="skill-readme">
                        <Markdown md={markdown()} id={"skill-" + item().name} />
                      </View>
                    </If>
                  </View>
                )}
              </If>
            </Scroll>
          }
        >
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 8 }}>
            <Spinner size={18} tint={colors.muted} />
            <Note
              text={
                panel.kind === "sources"
                  ? t("正在加载市场源…", "Loading sources…")
                  : t("正在加载技能详情…", "Loading skill details…")
              }
            />
          </View>
        </If>
        <If when={s.actionError()}>
          <Note text={s.actionError()} error />
        </If>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button
            testID="skills-cancel"
            disabled={!!s.busy()}
            variant="secondary"
            label={action() ? t("取消", "Cancel") : t("关闭", "Close")}
            onPress={close}
          />
          <If when={action()}>
            <Button
              testID="skills-submit"
              label={action()}
              busy={!!s.busy()}
              disabled={
                (panel.kind === "sources" && (loading() || !!error())) ||
                (importing && !repository().trim())
              }
              variant={removing ? "danger" : "primary"}
              onPress={() => void submit()}
            />
          </If>
        </View>
      </View>
    </Dialog>
  );
}
