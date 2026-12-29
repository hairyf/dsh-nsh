import type { ActionExtension } from "../../client/inject/actions";
import { rewindActions } from "../adapt/rewind/action";
import { speechActions } from "../adapt/speech/actions";

export const extensions: readonly ActionExtension[] = [rewindActions, speechActions];
