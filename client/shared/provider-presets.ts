/*!
 * Provider catalog adapted from dsh-unified-provider 7ec0bee95da29f671f8f1bfecf75b1fa8017bd64,
 * model-bank (version pinned in package.json) and LobeHub localized descriptions:
 * https://github.com/lobehub/lobehub/tree/93383707733ffaa22c06ea45fe5288c7cd188776
 * Mapped to DSH provider and model fields in scripts/provider-catalog.ts.
 * MIT License
 *
 * Copyright (c) 2025-PRESENT dsh-tauri-desk
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * LobeHub Community License
 *
 * Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
 *
 * ----------
 *
 * From 1.0, LobeChat is licensed under the LobeHub Community License, based on Apache License 2.0 with the following additional conditions:
 *
 * 1. The commercial usage of LobeChat:
 *
 *   a. LobeChat may be utilized commercially, including as a frontend and backend service without modifying the source code.
 *
 *   b. a commercial license must be obtained from the producer if you want to develop and distribute a derivative work based on LobeChat.
 *
 * Please contact hello@lobehub.com by email to inquire about licensing matters.
 *
 *
 * 2. As a contributor, you should agree that:
 *
 *   a. The producer can adjust the open-source agreement to be more strict or relaxed as deemed necessary.
 *
 *   b. Your contributed code may be used for commercial purposes, including but not limited to its cloud edition.
 *
 * Apart from the specific conditions mentioned above, all other rights and restrictions follow the Apache License 2.0. Detailed information about the Apache License 2.0 can be found at http://www.apache.org/licenses/LICENSE-2.0.
 */
import type { ProviderModel } from "./providers";
import type { AiModelType, ModelAbilities } from "model-bank";
import { catalog } from "./provider-presets.data";

export type ProviderModelType = AiModelType | "tool";

export interface ProviderPreset {
  id: string;
  name: string;
  baseURL: string;
  api: string;
  models: ProviderModel[];
  website?: string;
  description?: string;
  descriptionEn?: string;
  codingPlan?: boolean;
  unavailable?: boolean;
  icon?: string;
  enabled?: boolean;
  capabilities?: Partial<Record<ProviderModelType, boolean>>;
  supportsHeaders?: boolean;
  supportsResponses?: boolean;
  supportsFetch?: boolean;
  supportsProxy?: boolean;
  checkModel?: string;
  settings?: Record<string, unknown>;
}

export type CatalogModel = [
  id: string,
  name: string,
  type: ProviderModelType,
  enabled: boolean,
  contextWindow: number | null,
  maxTokens: number | null,
  abilities: ModelAbilities,
  efforts?: string[] | ProviderModel["reasoningEfforts"],
];

export type CatalogEntry = Omit<ProviderPreset, "models"> & { models: CatalogModel[] };

// model-bank names the API values; DSH uses a separate canonical key for Off.
export function catalogEfforts(
  model: ProviderModel,
  api: string,
): ProviderModel["reasoningEfforts"] {
  if (model.reasoningEfforts !== undefined) return model.reasoningEfforts;
  const settings = model.settings as { reasoningEffort?: { levels?: string[] } } | undefined;
  const levels = settings?.reasoningEffort?.levels;
  if (!Array.isArray(levels)) return undefined;
  const map: Record<string, string> = {};
  for (const wire of levels) {
    const level = wire === "none" || wire === "no_think" ? "off" : wire;
    if (api === "google-generative-ai" && (level === "off" || level === "max")) continue;
    if (["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(level))
      map[level] = wire;
  }
  return Object.keys(map).some((level) => level !== "off") ? map : undefined;
}

export const providerPresets: ProviderPreset[] = catalog.map((provider) => ({
  ...provider,
  models: provider.models.map(
    ([id, name, type, enabled, contextWindow, maxTokens, abilities, efforts]) => {
      const model: ProviderModel = {
        id,
        name,
        type,
        enabled,
        abilities,
        providerId: provider.icon,
        source: "builtin",
        contextWindow: contextWindow ?? undefined,
        maxTokens: maxTokens ?? undefined,
        input: type === "asr" ? ["audio"] : abilities.vision ? ["text", "image"] : ["text"],
      };
      if (Array.isArray(efforts)) model.settings = { reasoningEffort: { levels: efforts } };
      else if (efforts !== undefined) model.reasoningEfforts = efforts;
      const mapped = catalogEfforts(model, provider.api);
      if (mapped !== undefined) model.reasoningEfforts = mapped;
      return model;
    },
  ),
}));
