// Browser demos have no connection to the computer's camera or dictation service.
export class PairScan {
  async nextFrame(): Promise<never> {
    throw Object.assign(new Error('Camera unavailable'), { code: 'ERR_CAMERA_NOT_AVAILABLE' })
  }
  async close() {}
}

export const Speech = {
  start(): never { throw new Error('Speech unavailable') },
}

export const NativeNotifications = {
  show: () => false,
  token: () => '',
  stop() {},
  listen() {},
  next: async () => '',
}

// A browser embeds one surface and has no operating system window or tray.
export const currentWindow = () => ({
  set() {},
  state: () => ({ visible: true, focused: true, minimized: false }),
})
export const Application = { quit() {} }
export const DesktopLifecycle = () => null
