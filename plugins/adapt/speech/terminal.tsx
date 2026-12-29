import { Text } from "nsh";
import { Button } from "nsh/base";
import type { TerminalAction } from "../../../client/inject/terminal-actions";
import { dictation, stopVoice } from "./voice";

export const speechTerminal: TerminalAction = {
  beforeSend: stopVoice,
  terminal(store, blocked, insert, { bold, muted, line }) {
    const mic = dictation(store, blocked, insert);
    return (
      <If when={!!mic.enabled()}>
        <Button
          testID="tui-composer-dictate"
          focusable={false}
          accessibilityLabel={mic.label()}
          tooltip={<Text>{mic.label()}</Text>}
          onPress={mic.toggle}
        >
          <Text class={mic.active() ? bold : muted} style={line}>
            {mic.active() ? "■" : store.settings().lang === "zh-CN" ? "听写" : "Mic"}
          </Text>
        </Button>
      </If>
    );
  },
};
