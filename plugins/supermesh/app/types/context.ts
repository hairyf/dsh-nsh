import type { DshStore } from '../../../../shared/app-store'

export interface ClientContext {
  store: DshStore
  compact: () => boolean
  layout: {
    beginNavigation: () => { aborted: boolean }
  }
  uiWorkspace: {
    openSession: (sessionId: string) => void
  }
  navigate?: (page: string) => void
}
