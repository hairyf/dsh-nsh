import { signal, Text, View, type WebViewNavigation, type WebViewRef } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { alpha, colors, fieldText, Icon, Tip, type IconName } from "../../../components/gallery-ui";
import { feedback } from "../sessions/controls";
import { destination, webUrl } from "./browser-driver";
import { note, row } from "../workspace/parts";

function Control(p: { icon: IconName; label: string; disabled?: boolean; selected?: boolean; expanded?: boolean; press: () => void }) {
  return <BaseButton accessibilityLabel={p.label} tooltip={<Tip label={p.label} />}
    selected={p.selected} expanded={p.expanded} disabled={p.disabled} onPress={p.press} {...feedback(p.selected)}
    style={{ width: 27, height: 28, alignItems: "center", justifyContent: "center", borderRadius: 5,
      opacity: p.disabled ? .32 : 1, backgroundColor: p.selected ? alpha(colors.text, .1) : "transparent" }}>
    <Icon name={p.icon} size={17} tint={p.selected ? colors.text : colors.muted} />
  </BaseButton>;
}

export function BrowserToolbar(p: {
  t: (zh: string, en: string) => string;
  address: string;
  onChange: (value: string) => void;
  navigate: (value: string) => void;
  state: WebViewNavigation | null;
  page: () => WebViewRef | undefined;
  enabled: boolean;
  inspecting: boolean;
  inspect: (enabled: boolean) => void;
  sending: boolean;
  screenshot: () => void;
  external: () => void;
  downloads: readonly string[];
}) {
  const focused = signal(false),
    showDownloads = signal(false);
  const hint = () => p.t("搜索或输入网址", "Search or enter URL");
  return (
    <View>
      <View style={{ ...row, gap: 2, paddingHorizontal: 7, paddingVertical: 6 }}>
        <Control
          icon="arrow-left"
          label={p.t("后退", "Back")}
          disabled={!p.state?.canGoBack}
          press={() => p.page()?.goBack()}
        />
        <Control
          icon="arrow-right"
          label={p.t("前进", "Forward")}
          disabled={!p.state?.canGoForward}
          press={() => p.page()?.goForward()}
        />
        <Control
          icon={p.state?.loading ? "close" : "reload"}
          disabled={!p.enabled}
          label={p.state?.loading ? p.t("停止", "Stop") : p.t("刷新", "Reload")}
          press={() => (p.state?.loading ? p.page()?.stopLoading() : p.page()?.reload())}
        />
        <View
          style={{
            ...row,
            flex: 1,
            minWidth: 0,
            height: 30,
            borderRadius: 15,
            marginHorizontal: 4,
            gap: 7,
            paddingHorizontal: 10,
            backgroundColor: alpha(colors.text, focused() ? 0.09 : 0.055),
          }}
        >
          <Input
            value={focused() ? p.address : (webUrl(p.address)?.host ?? p.address)}
            accessibilityLabel={hint()}
            placeholder={hint()}
            autoCorrect={false}
            autoCapitalize="none"
            selectTextOnFocus
            style={{ ...fieldText({ inWell: true }), flex: 1, minWidth: 0, height: 30 }}
            onFocus={() => focused.set(true)}
            onBlur={() => focused.set(false)}
            onChange={(e) => p.onChange(e.value)}
            onSubmit={(e) => p.navigate(e.text)}
          />
        </View>
        <Control
          icon="download"
          label={p.t("下载", "Downloads")}
          expanded={showDownloads()}
          selected={showDownloads()}
          press={() => showDownloads.set(!showDownloads())}
        />
        <Control
          icon="inspect-cursor"
          label={p.t("选取元素并评论", "Inspect and comment")}
          disabled={!p.enabled}
          selected={p.inspecting}
          press={() => p.inspect(!p.inspecting)}
        />
        <Control
          icon="camera"
          label={p.t("截图添加到会话", "Capture to chat")}
          disabled={!p.enabled || p.sending}
          press={p.screenshot}
        />
        <Control
          icon="external"
          label={p.t("在外部浏览器打开", "Open externally")}
          disabled={!destination(p.address)}
          press={p.external}
        />
      </View>
      <If when={showDownloads()}>
        <Text style={{ ...note(), padding: 10, userSelect: "text" }}>
          {p.downloads.join("\n") || p.t("暂无下载", "No downloads yet")}
        </Text>
      </If>
    </View>
  );
}
