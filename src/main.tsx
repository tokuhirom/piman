import { isTauri } from '@tauri-apps/api/core'
import { render } from 'preact'
import { startPwa } from './pwa'
import { sampleFiles } from './state/sample'
import { Workspace } from './state/workspace'
import { LocalStore } from './storage/local'
import { App } from './ui/App'
import './style.css'

const STARTED_KEY = 'piman:started'

async function startWeb(root: HTMLElement) {
  startPwa()
  const ws = new Workspace(new LocalStore())
  await ws.load()
  // 全部消したあとにサンプルが復活しないように、最初の1回だけ入れる
  if (!localStorage.getItem(STARTED_KEY)) {
    if (!ws.list().length) await ws.replaceAll(sampleFiles())
    localStorage.setItem(STARTED_KEY, '1')
  }
  render(<App ws={ws} />, root)
}

const root = document.getElementById('app')!
// アプリ版でしか使わないコードは、Web版では読み込まない
await (isTauri() ? import('./desktop').then((m) => m.startDesktop(root)) : startWeb(root))
