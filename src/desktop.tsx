import { getCurrentWindow } from '@tauri-apps/api/window'
import { render } from 'preact'
import { Workspace } from './state/workspace'
import { TauriStore } from './storage/tauri'
import { App } from './ui/App'
import { WorkspaceContext } from './ui/context'
import { FolderStorage } from './ui/Pages'

/** アプリ版の起動。Web版と違い、サンプルデータは入れない */
export async function startDesktop(root: HTMLElement) {
  const store = await TauriStore.open()
  const ws = new Workspace(store)
  try {
    await ws.load()
  } catch (e) {
    // 外付けディスクが外れているときなど。フォルダを選び直せるようにする
    render(
      <WorkspaceContext.Provider value={ws}>
        <div class="page">
          <h1>保存フォルダを開けません</h1>
          <p class="warn">{String(e)}</p>
          <FolderStorage folder={store.folder} />
        </div>
      </WorkspaceContext.Provider>,
      root,
    )
    return
  }

  // 閉じる前に保存を待つ。保存できないときは1度だけ引き止め、もう一度閉じれば終わる
  let warned = false
  await getCurrentWindow().onCloseRequested(async (event) => {
    await ws.settle()
    if (ws.saveError && !warned) {
      warned = true
      event.preventDefault()
      ws.notify('保存できていない編集があります。もう一度閉じると、保存せずに終了します。')
    }
  })
  // Dockからの終了やログアウトは閉じる処理を通らないので、ほかのアプリに移った時点でも保存する
  window.addEventListener('blur', () => void ws.flush())

  if (store.skipped.length)
    ws.notify(`読めないファイルを飛ばしました（UTF-8で保存し直してください）: ${store.skipped.join('、')}`)
  render(<App ws={ws} />, root)
}
