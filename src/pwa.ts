/** ホーム画面への追加（PWA）。Web版だけで使う */

/** Chromium系だけにあるイベントで、標準の型定義にはない */
interface InstallPromptEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let pending: InstallPromptEvent | null = null
const listeners = new Set<() => void>()

function set(e: InstallPromptEvent | null) {
  pending = e
  for (const fn of listeners) fn()
}

export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  // iOSのSafariの独自の印
  (navigator as { standalone?: boolean }).standalone === true

export const canPrompt = () => pending !== null

export function onInstallChange(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** ブラウザの確認画面を出す。同じイベントは1度しか使えない */
export async function promptInstall() {
  const e = pending
  set(null)
  await e?.prompt()
}

export function startPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    // ブラウザの案内は止めず、画面のボタンからも出せるようにする
    set(e as InstallPromptEvent)
  })
  window.addEventListener('appinstalled', () => set(null))
  // 容量が足りないときにブラウザがデータを消さないように頼む
  if (isInstalled()) void navigator.storage?.persist?.()
  // 開発サーバーでは、古い画面が残ると紛らわしいので使わない
  if (import.meta.env.PROD)
    navigator.serviceWorker?.register('./sw.js').catch((e) => console.error(e))
}
