import type { AppPluginAdapter } from "../../client/inject/app-types";
import { cuaAnimationsAppPlugin } from "../adapt/cua-animations/app";
import { execHostAppPlugin } from "../adapt/exec-host/app";
import { forgeAppPlugin } from "../adapt/forge/app";
import { readAloudAdapter, voiceInputAdapter } from "../adapt/speech";
import { thirdKernelAppPlugin } from "../adapt/kernel/app";
import { dsBotAppPlugin } from "../adapt/bot/app/adapter";
import { sidechatAppPlugin } from "../adapt/sidechat/app";
import { supermeshAppPlugin } from "../adapt/supermesh/app";
import { connectorsAppPlugin } from "../adapt/connectors/app";
export const adapters: readonly AppPluginAdapter[] = [
  sidechatAppPlugin,
  supermeshAppPlugin,
  dsBotAppPlugin,
  thirdKernelAppPlugin,
  readAloudAdapter,
  voiceInputAdapter,
  cuaAnimationsAppPlugin,
  execHostAppPlugin,
  forgeAppPlugin,
  connectorsAppPlugin,
];
