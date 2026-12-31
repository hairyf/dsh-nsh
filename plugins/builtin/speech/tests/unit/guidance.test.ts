import { expect, test } from "bun:test";
import type { SpeechCatalog } from "../../shared/contracts";
import {
  voicePreparation,
  preparationCard,
  voiceOptions,
  canRecord,
  providerPatch,
  recognitionConfigured,
  speechCatalog,
} from "../../shared/guidance";
import { settingsCopy } from "../../shared/settings-copy";
const t = settingsCopy(() => false);
const local: SpeechCatalog["providers"][number] = {
  id: "sensevoice-local",
  name: "SenseVoiceSmall (INT8)",
  location: "host-local",
  languages: ["zh", "auto", "custom"],
  preparation: { phase: "ready" },
};
const catalog: SpeechCatalog = {
  providers: [
    local,
    { ...local, id: "deepseek-asr", location: "cloud", languages: ["auto", "en"] },
  ],
  selection: { mode: "explicit", providerId: local.id, language: "en" },
  maxAudioBytes: 32000,
  maxDurationSeconds: 1,
};
test("explicit local stays local; unsupported hint survives and languages keep menu order", () => {
  const view = voicePreparation(catalog, { t });
  expect(view.cards).toEqual([local]);
  expect(view.cloudBilled).toBe(false);
  expect(view.fallback).toBe(true);
  expect(providerPatch(catalog, "deepseek-asr")).toEqual({ providerId: "deepseek-asr" });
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
  expect(view.officialOrder).toBe(true);
  expect(view.cards[0].id).toBe("deepseek-asr");
});
test("cloud-only hosts keep a missing local preference until the user chooses a service", () => {
  const cloud = {
    ...local,
    id: "deepseek-asr",
    location: "cloud" as const,
    languages: ["auto"],
    preparation: { phase: "unavailable", reason: "sign-in-required" },
  };
  const host = {
    ...catalog,
    providers: [cloud],
    selection: { ...catalog.selection, language: "auto" },
  };
  const explicit = voicePreparation(host, { t });
  expect(explicit.selected).toBeUndefined();
  expect(explicit.cloudBilled).toBe(false);
  expect(recognitionConfigured(host)).toBeUndefined();
  for (const providerId of ["auto", cloud.id]) {
    expect(providerPatch(host, providerId)).toEqual({ providerId, language: "auto" });
  }
  const automatic: SpeechCatalog = {
    ...host,
    selection: { ...host.selection, mode: "auto", providerId: cloud.id },
  };
  const view = voicePreparation(automatic, { t });
  expect(view.officialOrder).toBe(false);
  expect(view.cloudBilled).toBe(true);
  expect(view.cards).toEqual([cloud]);
  expect(recognitionConfigured(automatic)).toBe(false);
  expect(canRecord(view.selected)).toBe(false);
});
test("only registered recognizers with unambiguous identities can be selected", () => {
  expect(speechCatalog(catalog)).toBe(catalog);
  for (const invalid of [
    { id: "whisper-1", input: ["audio"], type: "asr" },
    { ...local, id: "auto" },
    { ...local, id: "other", languages: ["zh"] },
    { ...local, location: "unspecified" },
    local,
  ]) {
    expect(
      speechCatalog({ ...catalog, providers: [local, invalid] } as SpeechCatalog),
    ).toBeUndefined();
  }
  const studio = { ...local, id: "studio", location: "cloud" as const, name: "Studio" };
  const external = {
    ...catalog,
    providers: [...catalog.providers, studio],
    selection: { ...catalog.selection, providerId: studio.id },
  };
  const view = voicePreparation(speechCatalog(external)!, { t });
  expect(view.selected).toBe(studio);
  expect(view.cloudBilled).toBe(false);
  expect(view.officialOrder).toBe(false);
  expect(recognitionConfigured(external)).toBe(true);
});
test("only definite configuration states produce a positive or negative Chip", () => {
  const config = (phase: string, reason?: string) =>
    recognitionConfigured({
      ...catalog,
      providers: [{ ...local, preparation: { phase, reason } }],
    });
  for (const phase of ["ready", "standby", "waking"]) expect(config(phase)).toBe(true);
  for (const phase of ["unprepared", "downloading", "cancelled"]) expect(config(phase)).toBe(false);
  for (const phase of ["unknown", "checking", "loading", "failed", "unavailable"])
    expect(config(phase)).toBeUndefined();
  expect(config("unavailable", "sign-in-required")).toBe(false);
  expect(recognitionConfigured(undefined)).toBeUndefined();
  expect(recognitionConfigured({ ...catalog, providers: [] })).toBeUndefined();
  expect(
    recognitionConfigured({ ...catalog, providers: catalog.providers.slice(1) }),
  ).toBeUndefined();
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
