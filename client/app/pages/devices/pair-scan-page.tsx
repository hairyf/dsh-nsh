import {
  cleanup,
  context,
  effect,
  Image,
  type JSX,
  lifecycle,
  nativeComponent,
  platform,
  safeArea,
  signal,
  View,
  windowSize,
} from "nsh";
import { Button, createNavStack, NavPage, NavStack } from "nsh/base";
import { BackHandler } from "nsh/mobile";
import { colors, Icon, roundButtonLook, Spinner } from "../../../components/gallery-ui/index";
import { modalEscape } from "../../../components/native/modal-escape";
import { parsePairLink } from "./gateway";
import { type PairScanResult, scanPairCode } from "./pair-scan";
import { Heading } from "./parts";

type Translate = (zh: string, en: string) => string;
interface Scanner {
  open: (t: Translate) => Promise<PairScanResult>;
  cancel: () => void;
}
export const PairScanner = context<Scanner | undefined>(undefined);

type Request = { t: Translate; resolve: (result: PairScanResult) => void };

// The root stack keeps both the onboarding draft and an existing workspace
// mounted, with no device toolbar or drawer above the scanner.
export function PairNavigation(props: { children: JSX.Element }) {
  if (platform.desktop) return props.children;
  const pages = createNavStack<"app" | Request>(["app"]);
  let pending: Request | undefined;
  function finish(request: Request, result: PairScanResult) {
    if (pending !== request) return;
    pending = undefined;
    if (pages.routes().includes(request)) pages.pop();
    request.resolve(lifecycle() === "background" ? { status: "cancelled" } : result);
  }
  function cancel() {
    if (pending) finish(pending, { status: "cancelled" });
  }
  const scanner: Scanner = {
    open(t) {
      if (pending || lifecycle() === "background") return Promise.resolve({ status: "cancelled" });
      return new Promise((resolve) => {
        pending = { t, resolve };
        pages.push(pending);
      });
    },
    cancel,
  };
  cleanup(() => pending?.resolve({ status: "cancelled" }));
  return (
    <PairScanner.Provider value={scanner}>
      <NavStack state={pages} style={{ flex: 1 }}>
        {(route) =>
          route === "app" ? (
            <NavPage headerVisible={false}>{props.children}</NavPage>
          ) : (
            <NavPage
              testID="mobile-scan-page"
              headerVisible={false}
              animation="slide"
              onDismiss={() => finish(route, { status: "cancelled" })}
              style={{ backgroundColor: colors.background }}
            >
              <ScanPage t={route.t} finish={(result) => finish(route, result)} />
            </NavPage>
          )
        }
      </NavStack>
    </PairScanner.Provider>
  );
}

const CameraPreview = nativeComponent<
  {},
  {
    code: { value: string };
    ready: {};
    failure: { status: "failed" | "denied" | "unavailable" };
  }
>("dsh.pairCamera", { props: [], events: ["code", "ready", "failure"] });

type Capture = {
  ready: () => void;
  accept: (value: string) => boolean;
  finish: (result: PairScanResult) => void;
};

function IOSPreview(props: Capture) {
  const frames = [signal(""), signal("")];
  const visible = signal(-1);
  let loading = -1;
  let stopped = false;
  cleanup(() => {
    stopped = true;
  });
  const push = (src: string) => {
    if (loading !== -1) return;
    const next = visible() === 0 ? 1 : 0;
    if (frames[next]() === src) return;
    loading = next;
    frames[next].set(src);
  };
  const loaded = (index: number) => {
    if (index !== loading || stopped) return;
    visible.set(index);
    loading = -1;
    props.ready();
  };
  void scanPairCode(push, () => stopped, props.accept).then(
    (result) => {
      if (!stopped) props.finish(result);
    },
    () => {
      if (!stopped) props.finish({ status: "failed" });
    },
  );
  return (
    <View testID="mobile-scan-preview" style={{ flex: 1 }}>
      <Each of={[0, 1]}>
        {(index) => (
          <Image
            src={frames[index()]() || undefined}
            fadeDuration={0}
            onLoad={() => loaded(index())}
            onError={() => {
              if (loading === index()) loading = -1;
            }}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              opacity: visible() === index() ? 1 : 0,
            }}
          />
        )}
      </Each>
    </View>
  );
}

function ScanPage(props: { t: Translate; finish: Capture["finish"] }) {
  const { t, finish } = props;
  const ready = signal(false);
  const invalid = signal(false);
  const cancel = () => finish({ status: "cancelled" });
  modalEscape(() => true, cancel);
  effect(() => {
    if (platform.os === "android")
      return BackHandler.on("press", () => {
        cancel();
        return true;
      });
  });
  effect(() => {
    if (lifecycle() === "background") queueMicrotask(cancel);
  });
  function accept(value: string) {
    if (parsePairLink(value)) return true;
    invalid.set(true);
    return false;
  }
  const side = () => Math.min(windowSize().width * 0.76, windowSize().height * 0.56, 360);
  return (
    <View style={{ flex: 1 }}>
      {platform.os === "android" ? (
        <CameraPreview
          testID="mobile-scan-preview"
          style={{ flex: 1 }}
          onReady={() => ready.set(true)}
          onFailure={finish}
          onCode={({ value }) => {
            if (accept(value)) finish({ status: "ok", value });
          }}
        />
      ) : (
        <IOSPreview ready={() => ready.set(true)} accept={accept} finish={finish} />
      )}
      <View
        style={{
          pointerEvents: "none",
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View
          testID="mobile-scan-guide"
          class="border-2 border-white rounded-3xl items-center justify-center"
          style={{ width: side(), height: side() }}
        >
          <If when={!ready()}>
            <Spinner size={24} tint={colors.accent} />
          </If>
        </View>
      </View>
      <View style={{ position: "absolute", left: safeArea().left + 16, top: safeArea().top + 12 }}>
        <Button
          testID="mobile-scan-cancel"
          accessibilityLabel={t("返回", "Back")}
          {...roundButtonLook("secondary", { size: 36 })}
          onPress={cancel}
        >
          <Icon name="back" size={18} tint={colors.text} />
        </Button>
      </View>
      <View
        style={{
          position: "absolute",
          bottom: safeArea().bottom + 20,
          alignSelf: "center",
          maxWidth: "90%",
          padding: 14,
          borderRadius: 16,
          backgroundColor: colors.surface,
        }}
      >
        <Heading
          text={
            invalid()
              ? t(
                  "请扫描电脑「设备」页的配对码",
                  "Scan a pairing code from Devices on your computer.",
                )
              : t("将电脑上的配对码放入框内", "Place the pairing code inside the frame.")
          }
        />
      </View>
    </View>
  );
}
