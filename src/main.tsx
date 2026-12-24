import { render } from 'preact'
import { sampleFiles } from './state/sample'
import { Workspace } from './state/workspace'
import { LocalStore } from './storage/local'
import { App } from './ui/App'
import './style.css'

const STARTED_KEY = 'piman:started'

const ws = new Workspace(new LocalStore())
await ws.load()
// 全部消したあとにサンプルが復活しないように、最初の1回だけ入れる
if (!localStorage.getItem(STARTED_KEY)) {
  if (!ws.list().length) await ws.replaceAll(sampleFiles())
  localStorage.setItem(STARTED_KEY, '1')
}
render(<App ws={ws} />, document.getElementById('app')!)
