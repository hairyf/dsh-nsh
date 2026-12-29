import { computed, effect, linkedSignal } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import type { DetailLayout } from "../../shell/detail-layout";
import { DesktopWorkspace } from "./desktop-workspace";
import { liveJob, projectTurns } from "./session-data";

type Props = { store: DshStore; details: DetailLayout; showPrompt: (seq: number) => void };

export function DetailContent(p: Props) {
  return <Each of={[JSON.stringify([p.store.activeSessionId(),p.store.transcript().cwd])]} key={id => id}>{() => <DetailPage {...p} />}</Each>;
}

function DetailPage(p: Props) {
  const { store } = p;
  const chat = store.transcript;
  const t = (cn: string, en: string) => (store.settings().lang === "zh-CN" ? cn : en);
  const live = computed(() => chat().running || chat().jobs.some(liveJob));
  const now = linkedSignal(() => { live(); return Date.now(); });
  const data = computed(() => projectTurns(chat()));
  effect(() => {
    if (!live()) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  return (
    <DesktopWorkspace
      model={{ store, data, t, now }}
      details={p.details}
      showPrompt={p.showPrompt}
    />
  );
}
