import { createContext, useSyncExternalStore } from 'react'

/** 工作区通过 display:none 保活，不会触发卸载。轮询必须同时服从窗口和页签可见性。 */
export const ForegroundContext = createContext(true)

function subscribe(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

const visible = () => !document.hidden
export function useDocumentVisible() {
  return useSyncExternalStore(subscribe, visible, () => true)
}
