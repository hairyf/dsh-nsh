/*!
 * Provider catalog adapted from dsh-unified-provider 7ec0bee95da29f671f8f1bfecf75b1fa8017bd64,
 * model-bank@1.0.20261217035847 and LobeHub localized descriptions/runtime data:
 * https://github.com/lobehub/lobehub/tree/93383707733ffaa22c06ea45fe5288c7cd188776
 * Filtered to the reference grid and mapped to DSH provider and model fields.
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
import { catalog } from "./provider-presets.generated";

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
  supportsHeaders?: boolean;
  supportsResponses?: boolean;
  supportsFetch?: boolean;
  supportsProxy?: boolean;
  checkModel?: string;
  settings?: Record<string, unknown>;
}

// model-bank names the API values; DSH uses a separate canonical key for Off.
export function catalogEfforts(model: ProviderModel, api: string): ProviderModel["reasoningEfforts"] {
  if (model.reasoningEfforts !== undefined) return model.reasoningEfforts;
  const settings = model.settings as { reasoningEffort?: { levels?: string[] } } | undefined;
  const levels = settings?.reasoningEffort?.levels;
  if (!Array.isArray(levels)) return undefined;
  const map: Record<string, string> = {};
  for (const wire of levels) {
    const level = wire === "none" || wire === "no_think" ? "off" : wire;
    if (api === "google-generative-ai" && (level === "off" || level === "max")) continue;
    if (["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(level)) map[level] = wire;
  }
  return Object.keys(map).some(level => level !== "off") ? map : undefined;
}

export const providerPresets: ProviderPreset[] = catalog.map(provider => ({
  ...provider,
  models: provider.models.map(model => {
    const reasoningEfforts = catalogEfforts(model, provider.api);
    return reasoningEfforts === undefined ? model : { ...model, reasoningEfforts };
  }),
}));
