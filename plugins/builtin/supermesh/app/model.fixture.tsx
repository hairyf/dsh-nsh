import { mount, signal, Text, View } from "nsh";
import { InlineChoiceMenu } from "./components/inline-choice-menu";
import { Button, ModelSelect, type ModelSelectionValue } from "./components/primitives";
import { bindPluginContext, readPluginContext } from "./config/context";
import { createTranslator } from "./hooks/use-translation";

mount(() => {
  bindPluginContext({ ...readPluginContext(), t: createTranslator(() => false) });
  const stage = signal(0);
  const owner = signal("unknown");
  const value = signal<ModelSelectionValue | null>(null);
  const changes = signal(0);
  const catalog = () => ({
    groups: stage() < 3 ? [] : [
      { id: "deepseek-official", name: "DeepSeek Official", models: [
        { id: "route/flash:v1", name: "DeepSeek Flash", reasoning: {
          defaultEffort: "high", efforts: [
            { id: "off", name: "Off" }, { id: "high", name: "High" },
            ...(stage() === 3 ? [{ id: "xhigh", name: "Extra high" }] : []),
          ],
        } },
        { id: "minimal", name: "Simple" },
      ] },
      { id: "open-router", name: "Router", models: [
        { id: "route/flash:v1", name: "DeepSeek Flash", reasoning: { efforts: [{ id: "low", name: "Low" }] } },
      ] },
    ],
  });
  return <View style={{ padding: 16, gap: 8 }}>
    <ModelSelect testID="supermesh-model-default" value={value()} loading={stage() === 0} error={stage() === 1 ? "Offline" : null}
      catalog={catalog()} onReload={() => stage.update(x => x + 1)}
      onChange={selection => { value.set(selection); changes.update(n => n + 1); }} />
    <Text testID="committed">{[changes(), value()?.provider, value()?.model, value()?.reasoningEffort].join("|")}</Text>
    <InlineChoiceMenu label="Owners" placeholder="Choose owner" value={owner()} disabled={false}
      loading={stage() === 0} error={stage() === 1 ? "Owners unavailable" : null}
      options={stage() === 2 ? [] : [{ id: "alice", label: "Alice", disabled: true }, { id: "bob", label: "Bob" }]}
      onReload={() => stage.update(x => x + 1)} onChange={id => owner.set(id)} />
    <Button testID="ready" label="Ready" onPress={() => stage.set(3)} />
    <Button label="Fail" onPress={() => stage.set(1)} />
  </View>;
});
