import { createContext } from 'preact'
import { useContext, useEffect, useReducer } from 'preact/hooks'
import type { Workspace } from '../state/workspace'

export const WorkspaceContext = createContext<Workspace>(null as unknown as Workspace)
export const useWorkspace = () => useContext(WorkspaceContext)

/** 変更があるたびに再描画する。ルートで1度だけ使う */
export function useChanges(ws: Workspace) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => ws.subscribe(() => bump(undefined)), [ws])
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
export const modKey = (e: KeyboardEvent | MouseEvent) => (isMac ? e.metaKey : e.ctrlKey)
export const MOD = isMac ? '⌘' : 'Ctrl+'

/**
 * 変換中のキー入力かどうか。
 * Safariは変換確定のEnterを、compositionendの後にkeyCode 229で送ってくる。
 */
export const isImeKey = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229
