import type { DshStore } from '../../../../../client/shared/app-store'

export interface ClientContext {
  store: DshStore
  contentWidth: () => number
  compact: () => boolean
  layout: {
    beginNavigation: () => { aborted: boolean }
  }
  uiWorkspace: {
    openSession: (sessionId: string) => void
  }
  navigate?: (page: string) => void
}
