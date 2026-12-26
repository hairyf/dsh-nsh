import { expect, test } from "bun:test";
import type { SpeechCatalog } from "../../contracts";
import { voicePreparation, preparationCard, voiceOptions, canRecord } from "../../guidance";
import { settingsCopy } from "../../settings-copy";
const t = settingsCopy(() => false);
const local: SpeechCatalog["providers"][number] = {
  id: "sensevoice-local",
  name: "SenseVoiceSmall (INT8)",
  location: "host-local",
  languages: ["zh", "auto", "custom"],
  preparation: { phase: "ready" },
};
const catalog: SpeechCatalog = {
  providers: [local, { ...local, id: "cloud", location: "cloud", languages: ["en"] }],
  selection: { mode: "explicit", providerId: local.id, language: "en" },
  maxAudioBytes: 32000,
  maxDurationSeconds: 1,
};
test("explicit local stays local; unsupported hint survives and languages keep menu order", () => {
  const view = voicePreparation(catalog, { t });
  expect(view.cards).toEqual([local]);
  expect(view.cloudBilled).toBe(false);
  expect(view.fallback).toBe(true);
  expect(view.options.map((o) => o.value)).toEqual(["auto", "zh", "en", "custom"]);
  expect(
    voicePreparation({ ...catalog, providers: catalog.providers.slice(1) }, { t }).cards,
  ).toEqual([]);
});
test("auto lists cloud before local, even when the Host resolved to local", () => {
  const view = voicePreparation(
    { ...catalog, selection: { ...catalog.selection, mode: "auto" } },
    { t },
  );
  expect(view.selected).toEqual(local);
  expect(view.cloudBilled).toBe(true);
  expect(view.cards[0].id).toBe("cloud");
});
test("only current sources can be used and byte percentage is floored", () => {
  const provider = {
    ...local,
    downloadSources: ["one"],
    preparation: { phase: "downloading", completedBytes: 1250000, totalBytes: 3000000 },
  };
  const view = preparationCard(provider, true, "removed", 0, t);
  expect(view.selectedSource).toBe("one");
  expect(view.metric).toContain("41");
  expect(canRecord(provider)).toBe(false);
  expect(
    preparationCard({ ...provider, downloadSources: ["one", "two"] }, true, "removed", 0, t)
      .selectedSource,
  ).toBe("");
});
test("voice menu localizes known voices without rejecting Host additions", () => {
  expect(voiceOptions(["tide", "third"], t)).toEqual([
    { value: "tide", title: "Tide (male)" },
    { value: "third", title: "third" },
  ]);
});
