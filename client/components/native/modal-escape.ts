import { effect, keymap } from "nsh";

// The shell may rebind its window shortcuts while a dialog is open. Always
// resolve the top layer at key time, even when the shell's binding is newer.
const layers: Array<() => void> = [];
export function modalOpen() { return layers.length > 0; }
export function cancelModal() { layers[layers.length - 1]?.(); }

export function modalEscape(open: () => boolean, cancel: () => void, command = false) {
  effect(() => {
    if (!open()) return;
    const layer = () => cancel();
    layers.push(layer);
    // Native child menus keep priority. Command fields would otherwise just
    // clear the query instead of cancelling the dialog in one keystroke.
    const release = keymap.bind({ escape: cancelModal }, { when: "always", overFocused: command });
    return () => {
      release();
      const index = layers.indexOf(layer);
      if (index >= 0) layers.splice(index, 1);
    };
  });
}
