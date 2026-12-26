import { type JSX, View } from "nsh";
import { Caption, Heading } from "./parts";

/** Shared label rhythm for phone connection fields, including compound password inputs. */
export function ConnectionField(p: { label: string; children: JSX.Element; error?: string }) {
  return <View style={{ gap: 6 }}>
    <Heading text={p.label} />
    {p.children}
    <If when={!!p.error}><Caption error text={p.error!} /></If>
  </View>;
}
