import { Buffer } from "buffer";
import { mkdir, readdir, unlink, writeFile } from "fs/promises";
import process from "process";
import { platform, signal, View, type ViewRef } from "nsh";
import { Share } from "nsh-extra";
import {
  Badge,
  Button,
  Card,
  colors,
  Icon,
  Inset,
  RowLabel,
  Toggle,
} from "../../components/gallery-ui";
import { copyText, PathLabel } from "../../components/native/path-label";
import type { RpcResult, LoggingSettings } from "../../shared/contracts/rpc";
import { crashLabel, createDiagnostics, logLevels } from "../../shared/diagnostics";
import { Choice } from "../features/providers/controls";
import { Tool } from "../features/sessions/controls";
import { Actions, Entry, Note, Page, type PageProps, SettingsRow, translator } from "./layout";

async function shareBundle(
  bundle: RpcResult<"runtime/loggingExport">,
  active: () => boolean,
  anchor?: ViewRef,
) {
  if (!bundle.base64 || !process.dataDir || !(await Share.available()))
    throw Error("logging/share-unavailable");
  const dir = process.dataDir + "/diagnostics-exports";
  await mkdir(dir, { recursive: true });
  // Android returns as soon as a target is selected. Retain that copy long
  // enough for the receiving application to read it, even if NSH restarts.
  for (const file of await readdir(dir)) {
    const at = /^diagnostics-([0-9]+)-[a-z0-9-]+[.]zip$/.exec(file)?.[1];
    if (at && Date.now() - Number(at) > 86400000) await unlink(dir + "/" + file).catch(() => {});
  }
  const path = dir + "/diagnostics-" + Date.now() + "-" + crypto.randomUUID() + ".zip";
  let shared = false;
  try {
    await writeFile(path, Buffer.from(bundle.base64, "base64"));
    if (!active()) return false;
    shared = (await Share.show({ title: "DSH NSH", files: [path], anchor })).action === "shared";
    return shared;
  } finally {
    if (!shared) await unlink(path).catch(() => {});
  }
}

export function DiagnosticsPage(p: PageProps) {
  return (
    <Each of={[p.store.deviceScope()]} key={(device) => device}>
      {() => <DeviceDiagnostics {...p} />}
    </Each>
  );
}

function DeviceDiagnostics(p: PageProps) {
  const t = translator(p.store);
  const zh = () => p.store.settings().lang === "zh-CN";
  let anchor: ViewRef | undefined;
  const d = createDiagnostics(
    p.store,
    platform.desktop ? undefined : (bundle, active) => shareBundle(bundle, active, anchor),
  );
  const browsing = signal(false);
  const history = signal(false);
  const recovery = signal(false);
  const disabled = () => Boolean(d.busy());
  const sensitive = () => t("日志包含完整对话内容", "Include sensitive payloads in diagnostics");
  const level = () => t("日志级别", "Log level");
  const date = (at: number) => new Date(at).toLocaleString();
  return (
    <Page id="diagnostics" compact={p.compact} title={t("诊断", "Diagnostics")}>
      <If when={d.error()}>
        <Note error text={d.error()} />
      </If>
      <If
        when={d.info()}
        else={
          <If
            when={disabled()}
            else={<Button label={t("重试", "Retry")} onPress={() => void d.load()} />}
          >
            <Note text={t("正在读取日志信息…", "Loading logs…")} />
          </If>
        }
      >
        {(info) => (
          <View style={{ gap: 32 }}>
            <Card flush>
              <SettingsRow
                first
                controlWidth={196}
                label={level()}
                detail={t(
                  "写入诊断日志文件的最低日志级别",
                  "Minimum severity recorded to diagnostic logs",
                )}
              >
                <Choice
                  label={level()}
                  items={logLevels}
                  value={info().level}
                  disabled={disabled()}
                  change={(value) => void d.update({ level: value as LoggingSettings["level"] })}
                />
              </SettingsRow>
              <SettingsRow
                inline
                label={sensitive()}
                detail={t(
                  "在诊断日志中记录对话与调用详情，仅建议排查问题时开启",
                  "Include prompt and tool payloads in diagnostic logs. Enable only when troubleshooting.",
                )}
              >
                <Toggle
                  value={info().includeSensitive}
                  label={sensitive()}
                  busy={disabled()}
                  onChange={(includeSensitive) => void d.update({ includeSensitive })}
                />
              </SettingsRow>
            </Card>
            <View style={{ gap: 10 }}>
              <View
                style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}
              >
                <View style={{ flexGrow: 1 }}>
                  <RowLabel strong label={t("日志文件", "Log files")} />
                </View>
                <Actions>
                  <Tool
                    name="reload"
                    label={t("刷新日志路径", "Refresh log folder")}
                    testID="logging-reload"
                    disabled={disabled()}
                    onPress={() => void d.load(true)}
                  />
                  <View
                    ref={(node) => {
                      anchor = node;
                    }}
                  >
                    <Button
                      size="small"
                      icon="download"
                      variant="secondary"
                      testID="logging-export"
                      label={
                        d.busy() === "export"
                          ? t("正在导出…", "Exporting…")
                          : t("导出诊断包", "Export diagnostics bundle")
                      }
                      disabled={disabled()}
                      onPress={d.prepare}
                    />
                  </View>
                </Actions>
              </View>
              <Note
                text={t(
                  "打开本机日志目录，或导出本次运行的诊断包。",
                  "Open this device’s logs or export a troubleshooting bundle.",
                )}
              />
              <If when={d.message()}>
                <Note text={d.message()} />
              </If>
              <Card flush>
                <Inset padding={14}>
                  <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                    <Icon name="folder" size={16} tint={colors.muted} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <PathLabel path={info().dir} passive />
                    </View>
                    <Tool
                      name="copy"
                      testID="logging-copy-folder"
                      label={t("复制路径", "Copy path")}
                      onPress={() => void copyText(info().dir, zh())}
                    />
                    <Button
                      testID="logging-open-folder"
                      disabled={disabled()}
                      label={platform.desktop ? t("打开", "Open") : t("浏览", "Browse")}
                      icon="folder-open"
                      variant="secondary"
                      size="small"
                      onPress={() => {
                        if (platform.desktop) return void d.open();
                        browsing.set(!browsing());
                        d.preview.set(null);
                        if (browsing()) void d.load();
                      }}
                    />
                  </View>
                  <If when={browsing()}>
                    <Actions>
                      <Each of={info().files} key={(file) => file}>
                        {(file) => (
                          <Button
                            label={file()}
                            size="small"
                            variant="secondary"
                            disabled={disabled()}
                            selected={d.preview()?.name === file()}
                            onPress={() =>
                              d.preview()?.name === file()
                                ? d.preview.set(null)
                                : void d.read(file())
                            }
                          />
                        )}
                      </Each>
                      <If when={!info().files.length}>
                        <Note text={t("暂无日志文件", "No logs yet")} />
                      </If>
                    </Actions>
                  </If>
                  <If when={d.confirm() !== null}>
                    <View testID="logging-export-confirm" style={{ gap: 8 }}>
                      <Actions>
                        <Badge
                          tone={d.confirm() ? "danger" : "warn"}
                          label={t("导出诊断包？", "Export diagnostics bundle?")}
                        />
                      </Actions>
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          gap: 8,
                          alignItems: "center",
                        }}
                      >
                        <View style={{ flexGrow: 1, flexBasis: 145 }}>
                          <Note text={d.warning()} />
                        </View>
                        <Actions end>
                          <Button
                            variant="ghost"
                            size="small"
                            label={t("取消", "Cancel")}
                            onPress={() => d.confirm.set(null)}
                          />
                          <Button
                            variant={d.confirm() ? "danger" : "primary"}
                            size="small"
                            testID="logging-confirm"
                            label={t("继续导出", "Export")}
                            onPress={() => void d.exportBundle()}
                          />
                        </Actions>
                      </View>
                    </View>
                  </If>
                  <If when={d.exported()}>
                    <Actions>
                      <Note text={t("已导出", "Exported")} />
                      <PathLabel path={d.exported()} zh={zh()} />
                    </Actions>
                  </If>
                  <If when={d.preview()}>
                    {(file) => <Note text={file().text || t("日志为空", "Empty log")} />}
                  </If>
                </Inset>
              </Card>
            </View>
            <Card title={t("异常恢复", "Recovery")} flush>
              <Entry
                icon="clock"
                title={t("崩溃历史", "Crash history")}
                expanded={history()}
                testID="logging-history"
                onPress={() => history.set(!history())}
                detail={
                  info().crashes.length
                    ? crashLabel(info().crashes[0].stage, zh()) + " · " + date(info().crashes[0].at)
                    : t("暂无异常退出记录", "No unexpected exits")
                }
              />
              <If when={history()}>
                <Inset>
                  <If when={!info().crashes.length}>
                    <Note
                      text={t("最近运行未检测到异常退出。", "No crashes detected in recent runs.")}
                    />
                  </If>
                  <Each of={info().crashes} key="index">
                    {(crash) => (
                      <View style={{ gap: 6 }}>
                        <Actions>
                          <Badge tone="warn" label={crashLabel(crash().stage, zh())} />
                          <Note text={date(crash().at)} />
                        </Actions>
                        <Note text={crash().reason} />
                        <PathLabel path={crash().dir} zh={zh()} />
                      </View>
                    )}
                  </Each>
                </Inset>
              </If>
              <Entry
                icon="undo"
                title={t("配置自动恢复", "Automatic configuration recovery")}
                expanded={recovery()}
                testID="logging-recovery"
                onPress={() => recovery.set(!recovery())}
                detail={
                  info().recovery
                    ? date(info().recovery!.at)
                    : t("暂无自动恢复记录", "No automatic recovery recorded")
                }
              />
              <If when={recovery()}>
                <Inset>
                  <If
                    when={info().recovery}
                    else={
                      <Note
                        text={t(
                          "配置损坏时，系统会保留原文件并尝试恢复最近的有效备份。",
                          "If the configuration is damaged, the original is preserved and the latest valid backup is restored when available.",
                        )}
                      />
                    }
                  >
                    {(record) => (
                      <View style={{ gap: 8 }}>
                        <Note
                          text={
                            t("配置文件损坏，行 / 列", "Damaged configuration, line / column") +
                            " · " +
                            record().line +
                            " / " +
                            record().column
                          }
                        />
                        <Note
                          text={
                            record().source
                              ? t("已从备份恢复", "Restored from backup")
                              : t("已恢复默认配置", "Restored defaults")
                          }
                        />
                        <If when={record().source}>
                          <PathLabel path={record().source!} zh={zh()} />
                        </If>
                        <Note text={t("已保留原文件", "Preserved original")} />
                        <PathLabel path={record().preserved} zh={zh()} />
                      </View>
                    )}
                  </If>
                </Inset>
              </If>
            </Card>
          </View>
        )}
      </If>
    </Page>
  );
}
