import { useEffect, useState } from 'preact/hooks'
import { isDate, today } from '../core/dates'
import { titleOf } from '../core/doc'
import { isUnsorted } from '../core/tasks'
import type { Workspace } from '../state/workspace'
import { isImeKey, modKey, MOD, useChanges, WorkspaceContext } from './context'
import { DailyPage, FilePage, HelpPage, NotesPage, SearchPage, TasksPage } from './Pages'

interface Route {
  view: string
  name: string
  params: URLSearchParams
}

function parseHash(): Route {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?')
  const [view, ...rest] = path.split('/')
  let name = rest.join('/')
  try {
    name = decodeURIComponent(name)
  } catch {
    // 不正なURLは、見つからないページとして扱う
  }
  return { view, name, params: new URLSearchParams(query) }
}

export function App({ ws }: { ws: Workspace }) {
  useChanges(ws)
  const [route, setRoute] = useState(parseHash)
  const [day, setDay] = useState(today)

  useEffect(() => {
    const onHash = () => {
      ws.focus = ws.selection = null
      setRoute(parseHash())
    }
    const onKey = (e: KeyboardEvent) => {
      if (isImeKey(e)) return
      if (modKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        location.hash = '#/search'
      }
    }
    const flush = () => void ws.flush()
    const wake = () => (document.hidden ? flush() : setDay(today()))
    // 開いたまま日付が変わったら、今日の内容に切り替える
    const clock = setInterval(() => setDay(today()), 30_000)
    window.addEventListener('hashchange', onHash)
    window.addEventListener('keydown', onKey)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearInterval(clock)
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [ws])

  const { view, name, params } = route
  const zoom = params.get('z')
  let page
  let title = '今日'
  if (view === 'tasks' && !name) [page, title] = [<TasksPage />, 'タスク']
  else if (view === 'notes' && !name) [page, title] = [<NotesPage />, 'メモ']
  else if (view === 'search') [page, title] = [<SearchPage initial={params.get('q') ?? ''} />, '検索']
  else if (view === 'help') [page, title] = [<HelpPage />, '使い方とデータ']
  else if (view === 'tasks' || view === 'notes') {
    const path = ws.html(`${view}/${name}`) === null ? `${view}/${name}.md` : `${view}/${name}`
    ;[page, title] = [<FilePage path={path} zoom={zoom} />, titleOf(path)]
  } else {
    const date = view === 'daily' && isDate(name) ? name : day
    page = <DailyPage key={date} date={date} zoom={zoom} />
    if (date !== day) title = date
  }
  useEffect(() => {
    document.title = `${title} - piman`
  }, [title])

  const count = ws.tasks().filter(isUnsorted).length
  const link = (to: string, label: string, active: boolean, extra?: preact.ComponentChildren) => (
    <a href={to} aria-current={active ? 'page' : undefined}>
      <span>{label}</span>
      {extra}
    </a>
  )
  return (
    <WorkspaceContext.Provider value={ws}>
      <nav class="side" aria-label="メニュー">
        <strong class="brand">piman</strong>
        {link('#/', '今日', !['tasks', 'notes', 'search', 'help'].includes(view))}
        {link('#/tasks', 'タスク', view === 'tasks', count > 0 && <small title="未仕分けの件数">{count}</small>)}
        {link('#/notes', 'メモ', view === 'notes')}
        {link('#/search', '検索', view === 'search', <kbd>{MOD}K</kbd>)}
        {link('#/help', '使い方', view === 'help')}
      </nav>
      <div class="main">
        {ws.saveError && (
          <p class="save-error" role="alert">
            保存できていません。{ws.store.folder
              ? '保存フォルダに書き込めるか確認してください。'
              : 'ブラウザの保存容量が足りない可能性があります。'}{' '}
            <button type="button" onClick={() => void ws.flush()}>もう一度保存する</button>
          </p>
        )}
        {page}
      </div>
      <div class="notices" role="status">
        {ws.notices.map((n) => (
          <div key={n.id}>
            {n.text}
            {n.action && (
              <button
                type="button"
                onClick={() => {
                  ws.dismiss(n.id)
                  n.action!.run()
                }}
              >
                {n.action.label}
              </button>
            )}
            <button type="button" aria-label="閉じる" onClick={() => ws.dismiss(n.id)}>×</button>
          </div>
        ))}
      </div>
    </WorkspaceContext.Provider>
  )
}
