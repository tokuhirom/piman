import { useEffect, useReducer, useState } from 'preact/hooks'
import { addDays, formatDate, isDate, today, weekday } from '../core/dates'
import { folderOf, serializeDoc, setMetaList, titleOf } from '../core/doc'
import { parseQuery } from '../core/filter'
import { safeUrl } from '../core/inline'
import { EVENT_PREFIX, eventAnchor } from '../core/markdown'
import { createNode, find, insert, iterate, locate, type OutlineNode } from '../core/outline'
import type { ScheduleEvent } from '../core/schedule'
import {
  DUE_SOON_DAYS,
  dailyTasks,
  isUnsorted,
  needsReviewDate,
  STATUSES,
  STATUS_LABEL,
  taskSearchText,
  toTask,
  type Status,
  type Task,
} from '../core/tasks'
import { canPrompt, isInstalled, onInstallChange, promptInstall } from '../pwa'
import { fileHash } from '../state/workspace'
import { sampleFiles } from '../state/sample'
import type { Folder } from '../storage/types'
import { MOD, isMac, useWorkspace } from './context'
import { HtmlView, htmlText } from './HtmlView'
import { Outliner } from './Outliner'
import { LaterButton, QuickAdd, TaskSection } from './TaskParts'

const dailyPath = (date: string) => `daily/${date}.md`

/** 1ファイル分のアウトライン。絞り込みとズームを受け持つ */
function DocumentOutline(props: {
  path: string
  zoom: string | null
  hidden?: (n: OutlineNode) => boolean
  placeholder?: string
}) {
  const ws = useWorkspace()
  const { path, hidden } = props
  const [query, setQuery] = useState('')
  const { root } = ws.doc(path)
  const zoomed = props.zoom
    ? [...iterate(root)].find((n) => n.id === props.zoom || n.anchor === props.zoom)
    : undefined
  const crumbs = zoomed ? locate(root, zoomed.id)!.ancestors.slice(1) : []
  const go = (id: string | null) => {
    const node = id ? find(root, id) : null
    location.hash = fileHash(path, node ? (node.anchor ?? node.id) : null)
  }
  return (
    <div class="document">
      <div class="document-bar">
        {zoomed && (
          <nav class="crumbs" aria-label="拡大表示の位置">
            <a href={fileHash(path)}>{path.startsWith('daily/') ? '日記' : titleOf(path)}</a>
            {crumbs.map((c) => (
              <a key={c.id} href={fileHash(path, c.anchor ?? c.id)}>
                {c.text.split('\n')[0].slice(0, 24) || '（空）'}
              </a>
            ))}
          </nav>
        )}
        <input
          type="search"
          class="filter"
          placeholder="絞り込む  #タグ  @日付  is:open"
          aria-label="このページを絞り込む"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.isComposing) setQuery('')
          }}
        />
      </div>
      <Outliner
        path={path}
        baseId={zoomed?.id}
        showBase={!!zoomed}
        hidden={hidden}
        query={query}
        onFilter={setQuery}
        onZoom={go}
        placeholder={props.placeholder}
      />
    </div>
  )
}

function EventItem({ event, date }: { event: ScheduleEvent; date: string }) {
  const ws = useWorkspace()
  const path = dailyPath(date)
  const { root } = ws.doc(path)
  const anchor = eventAnchor(event.id)
  const memo = root.children.find((n) => n.anchor === anchor)
  const [query, setQuery] = useState('')
  const start = () => {
    const child = createNode()
    const next = memo
      ? insert(root, memo.id, memo.children.length, [child])
      : insert(root, root.id, root.children.length, [createNode(event.title, { anchor, children: [child] })])
    ws.edit(path, { root: next })
    ws.setFocus(path, child.id, 0)
  }
  return (
    <li class="event">
      <div class="event-time">
        <time>{event.start || '終日'}</time>
        {event.end && <time class="end">{event.end}</time>}
      </div>
      <div class="event-main">
        <strong>{event.title}</strong>
        <div class="event-links">
          {event.links.map((l) => {
            const url = safeUrl(l.url)
            return url ? (
              <a key={l.url} href={url} target="_blank" rel="noopener noreferrer">
                {l.label}
              </a>
            ) : null
          })}
          {!memo?.children.length && (
            <button type="button" onClick={start}>メモを書く</button>
          )}
        </div>
        {memo && memo.children.length > 0 && (
          <Outliner path={path} baseId={memo.id} query={query} onFilter={(q) => setQuery(q === query ? '' : q)} />
        )}
      </div>
    </li>
  )
}

export function DailyPage({ date, zoom }: { date: string; zoom: string | null }) {
  const ws = useWorkspace()
  const now = today()
  const { events, error } = ws.schedule(date)
  const anchors = new Set(events.map((e) => eventAnchor(e.id)))
  const tasks = dailyTasks(ws.tasks(), date, now)
  const go = (d: string) => (location.hash = `#/daily/${d}`)
  // 予定が取り消されてもメモが消えて見えないように、対応する予定があるものだけを隠す
  const hidden = (n: OutlineNode) => !!n.anchor?.startsWith(EVENT_PREFIX) && anchors.has(n.anchor)
  const [, m, d] = date.split('-').map(Number)
  return (
    <div class="page daily">
      <header class="page-head">
        <h1>
          {m}月{d}日 <small>{weekday(date)}曜日{date === now && ' · 今日'}</small>
        </h1>
        <div class="date-nav">
          <button type="button" aria-label="前の日" onClick={() => go(addDays(date, -1))}>‹</button>
          <input
            type="date"
            aria-label="日付を選ぶ"
            value={date}
            onChange={(e) => isDate(e.currentTarget.value) && go(e.currentTarget.value)}
          />
          <button type="button" aria-label="次の日" onClick={() => go(addDays(date, 1))}>›</button>
          {date !== now && <button type="button" onClick={() => go(now)}>今日</button>}
        </div>
      </header>
      <div class="daily-body">
        <main>
          <DocumentOutline
            key={date}
            path={dailyPath(date)}
            zoom={zoom}
            hidden={hidden}
            placeholder="日記を書く"
          />
        </main>
        <aside>
          <section>
            <h2>予定</h2>
            {error && <p class="warn">読み取れない予定があります（schedule/{date}.json）。</p>}
            {events.length ? (
              <ul class="events">
                {events.map((e) => <EventItem key={date + e.id} event={e} date={date} />)}
              </ul>
            ) : (
              !error && <p class="empty">予定はありません。</p>
            )}
          </section>
          <TaskSection
            title="締め切り・見直し"
            tasks={tasks.attention}
            empty={date === now ? `${DUE_SOON_DAYS}日以内の締め切りも、見直しもありません。` : undefined}
          />
          <TaskSection title="実行中" tasks={tasks.doing} />
          {date === now && (
            <>
              <TaskSection title="未仕分け" tasks={tasks.unsorted} empty="未仕分けのタスクはありません。" />
              <QuickAdd placeholder="タスクを追加" onAdd={(t) => ws.createTask(t)} />
            </>
          )}
        </aside>
      </div>
    </div>
  )
}

export function TasksPage() {
  const ws = useWorkspace()
  const tasks = ws.tasks()
  const of = (s: string) => tasks.filter((t) => t.status === s)
  const byDue = (a: Task, b: Task) => (a.due ?? '9999').localeCompare(b.due ?? '9999')
  const other = tasks.filter((t) => !(STATUSES as readonly string[]).includes(t.status))
  const byReview = (a: Task, b: Task) => (a.review ?? '').localeCompare(b.review ?? '')
  const closed = (s: Status) => of(s).sort((a, b) => b.modified.localeCompare(a.modified))
  const icebox = of('icebox')
  return (
    <div class="page">
      <header class="page-head"><h1>タスク</h1></header>
      <QuickAdd placeholder="タスクを追加" onAdd={(t) => ws.createTask(t)} />
      <TaskSection title="実行中" tasks={of('in-progress').sort(byDue)} empty="実行中のタスクはありません。" />
      <TaskSection title="未仕分け" tasks={icebox.filter(isUnsorted).sort(byDue)} />
      <TaskSection title={STATUS_LABEL.planned} tasks={of('planned').sort(byReview)} />
      <TaskSection title={STATUS_LABEL['on-hold']} tasks={of('on-hold').sort(byReview)} />
      <TaskSection
        title={STATUS_LABEL.icebox}
        tasks={icebox.filter((t) => !isUnsorted(t)).sort(byReview)}
      />
      <TaskSection title="その他の状態" tasks={other} />
      {(['done', 'cancelled'] as const).map((s) => {
        const list = closed(s)
        return (
          list.length > 0 && (
            <details key={s}>
              <summary>{STATUS_LABEL[s]} {list.length}</summary>
              <TaskSection title="" tasks={list} />
            </details>
          )
        )
      })}
    </div>
  )
}

/** notes/ の下のどこにあるか。直下なら空 */
const subfolder = (path: string) => folderOf(path).split('/').slice(1).join('/')

export function NotesPage() {
  const ws = useWorkspace()
  const lines = (l: string[]) => l.filter(Boolean).slice(0, 3).join(' / ')
  const notes = [
    ...ws.list('notes').map(({ path, root }) => ({
      path,
      html: false,
      preview: lines(root.children.map((c) => c.text.split('\n')[0])),
    })),
    ...ws.htmlNotes().map(({ path, content }) => ({
      path,
      html: true,
      preview: lines(htmlText(content)),
    })),
  ].sort((a, b) => titleOf(a.path).localeCompare(titleOf(b.path), 'ja'))
  return (
    <div class="page">
      <header class="page-head"><h1>メモ</h1></header>
      <QuickAdd
        placeholder="新しいメモの題名"
        onAdd={(t) => (location.hash = fileHash(ws.createNote(t)))}
      />
      {notes.length ? (
        <ul class="notes">
          {notes.map((n) => (
            <li key={n.path}>
              <a href={fileHash(n.path)}>{titleOf(n.path)}</a>{' '}
              <small>{[subfolder(n.path), n.html && 'HTML'].filter(Boolean).join(' · ')}</small>
              <p>{n.preview}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p class="empty">メモはまだありません。</p>
      )}
    </div>
  )
}

function TitleInput({ path }: { path: string }) {
  const ws = useWorkspace()
  const [value, setValue] = useState(titleOf(path))
  const save = async () => {
    try {
      const to = await ws.rename(path, value)
      if (to !== path) location.replace(fileHash(to))
      else setValue(titleOf(path))
    } catch (e) {
      console.error(e)
      ws.notify('名前を変更できませんでした。')
      setValue(titleOf(path))
    }
  }
  return (
    <input
      class="title-input"
      aria-label="題名"
      value={value}
      onInput={(e) => setValue(e.currentTarget.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.isComposing || e.keyCode === 229) return
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}

function TaskMeta({ path }: { path: string }) {
  const ws = useWorkspace()
  const task = toTask(ws.doc(path))
  const known = (STATUSES as readonly string[]).includes(task.status)
  const date = (key: 'due' | 'review') => (
    <input
      type="date"
      value={task[key] ?? ''}
      onChange={(e) => {
        const { value } = e.currentTarget
        if (value && !isDate(value)) return
        // 着手待ちと保留の見直し日は消せない
        if (!value && key === 'review' && needsReviewDate(task.status))
          e.currentTarget.value = task.review ?? ''
        else ws.setTaskMeta(path, { [`${key}_date`]: value || null })
      }}
    />
  )
  const list = (key: 'tags' | 'contexts', label: string) => (
    <label>
      {label}{' '}
      <input
        class="list-input"
        key={task[key].join()}
        defaultValue={task[key].join(', ')}
        placeholder="カンマ区切り"
        onChange={(e) => {
          const items = e.currentTarget.value.split(/[,、]/).map((s) => s.trim().replace(/^[#@]/, ''))
          const meta = setMetaList(ws.doc(path).meta, key, [...new Set(items.filter(Boolean))])
          ws.edit(path, { meta })
        }}
      />
    </label>
  )
  return (
    <div class="task-meta">
      <div class="status" role="group" aria-label="状態">
        {STATUSES.map((s: Status) =>
          needsReviewDate(s) && task.status !== s ? (
            <LaterButton key={s} task={task} status={s} label={STATUS_LABEL[s]} />
          ) : (
            <button
              type="button"
              key={s}
              aria-pressed={task.status === s}
              onClick={() => task.status !== s && ws.setTaskMeta(path, { status: s, review_date: null })}
            >
              {STATUS_LABEL[s]}
            </button>
          ),
        )}
        {!known && <span class="unknown">{task.status}</span>}
      </div>
      <label>締め切り {date('due')}</label>
      {(needsReviewDate(task.status) || task.status === 'icebox') && (
        <label>見直し日 {date('review')}</label>
      )}
      {task.status === 'on-hold' && (
        <label>
          待っていること{' '}
          <input
            class="list-input"
            key={task.waitingFor}
            defaultValue={task.waitingFor ?? ''}
            onChange={(e) =>
              ws.setTaskMeta(path, { waiting_for: e.currentTarget.value.trim() || null })
            }
          />
        </label>
      )}
      {list('tags', 'タグ')}
      {list('contexts', 'コンテキスト')}
    </div>
  )
}

export function FilePage({ path, zoom }: { path: string; zoom: string | null }) {
  const ws = useWorkspace()
  if (!ws.exists(path))
    return (
      <div class="page">
        <header class="page-head"><h1>見つかりません</h1></header>
        <p>「{titleOf(path)}」は削除されたか、名前が変わっています。</p>
      </div>
    )
  const isTask = path.startsWith('tasks/')
  const remove = async () => {
    await ws.remove(path)
    location.hash = isTask ? '#/tasks' : '#/notes'
  }
  const html = ws.html(path)
  if (html !== null)
    return (
      <div class="page html-page">
        <header class="page-head">
          <h1>{titleOf(path)}</h1>
          <button type="button" class="quiet danger" onClick={remove}>削除</button>
        </header>
        <HtmlView path={path} content={html} />
      </div>
    )
  return (
    <div class="page">
      <header class="page-head">
        <TitleInput key={path} path={path} />
        <button type="button" class="quiet danger" onClick={remove}>削除</button>
      </header>
      {isTask && <TaskMeta path={path} />}
      <DocumentOutline key={path} path={path} zoom={zoom} placeholder="経緯や判断を書く" />
      <details class="source">
        <summary>保存されるMarkdown</summary>
        <pre>{`${path}\n\n${serializeDoc(ws.doc(path))}`}</pre>
      </details>
    </div>
  )
}

const DIR_LABEL: Record<string, string> = { tasks: 'タスク', notes: 'メモ', daily: '日記' }
const RESULT_LIMIT = 200

export function SearchPage({ initial }: { initial: string }) {
  const ws = useWorkspace()
  const [query, setQuery] = useState(initial)
  const test = parseQuery(query)
  const groups = test
    ? [
        ...ws.list().map((doc) => ({
          path: doc.path,
          head: doc.path.startsWith('tasks/') ? taskSearchText(toTask(doc)) : titleOf(doc.path),
          hits: [...iterate(doc.root)]
            .filter(test)
            .map((n) => ({ key: n.id, text: n.text, zoom: n.anchor ?? n.id })),
        })),
        ...ws.htmlNotes().map(({ path, content }) => ({
          path,
          head: titleOf(path),
          hits: htmlText(content)
            .map((text, i) => ({ key: String(i), text, zoom: null }))
            .filter((l) => test(createNode(l.text))),
        })),
      ]
        .map((g) => ({ ...g, title: test(createNode(g.head)) }))
        .filter((g) => g.title || g.hits.length)
        .sort((a, b) => Number(b.title) - Number(a.title) || b.path.localeCompare(a.path))
    : []
  let left = RESULT_LIMIT
  const total = groups.reduce((n, g) => n + g.hits.length, 0)
  return (
    <div class="page">
      <header class="page-head"><h1>検索</h1></header>
      <input
        type="search"
        class="search-box"
        autofocus
        ref={(el) => {
          if (el && !el.dataset.ready) {
            el.dataset.ready = '1'
            el.focus()
          }
        }}
        aria-label="すべてのファイルを検索"
        placeholder="言葉、#タグ、@2026-12、@<2026-12-31、is:open"
        value={query}
        onInput={(e) => {
          setQuery(e.currentTarget.value)
          history.replaceState(null, '', `#/search?q=${encodeURIComponent(e.currentTarget.value)}`)
        }}
      />
      {test && !groups.length && <p class="empty">見つかりませんでした。</p>}
      {total > RESULT_LIMIT && <p class="empty">{total}件のうち、先頭の{RESULT_LIMIT}件を表示しています。</p>}
      {groups.map(({ path, hits }) => {
        const shown = hits.slice(0, left)
        left -= shown.length
        const title = titleOf(path)
        return (
          <section class="result" key={path}>
            <h2>
              <a href={fileHash(path)}>{isDate(title) ? formatDate(title) : title}</a>{' '}
              <small>{DIR_LABEL[path.split('/')[0]]}</small>
            </h2>
            <ul>
              {shown.map((n) => (
                <li key={n.key}><a href={fileHash(path, n.zoom)}>{n.text}</a></li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

const SHORTCUTS: [string, string][] = [
  ['Enter', '次の項目を作る'],
  ['Shift+Enter', '項目の中で改行'],
  ['Tab / Shift+Tab', '階層を下げる／上げる'],
  [`${isMac ? '⌥' : 'Alt+'}↑ / ↓`, '項目を上下に動かす'],
  [`${MOD}Enter`, 'チェックボックスを切り替える'],
  [`${MOD}.`, '折りたたむ／展開する'],
  [`${MOD}] / ${MOD}[`, '拡大して表示／戻る'],
  [`${MOD}Z / ${isMac ? '⇧⌘Z' : 'Ctrl+Shift+Z'}`, '元に戻す／やり直す'],
  ['Shift+↑ / ↓、Esc', '項目を選択する'],
  [isMac ? '⇧⌘Backspace' : 'Ctrl+Shift+Backspace', '項目を削除する'],
  [`${MOD}K`, 'すべてのファイルを検索する'],
]

export function HelpPage() {
  const { folder } = useWorkspace().store
  return (
    <div class="page">
      <header class="page-head"><h1>使い方とデータ</h1></header>
      <h2>キー操作</h2>
      <dl class="shortcuts">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>
        ))}
      </dl>
      {!folder && <HomeScreen />}
      <h2>保存先</h2>
      {folder ? <FolderStorage folder={folder} /> : <BrowserStorage />}
    </div>
  )
}

export function FolderStorage({ folder }: { folder: Folder }) {
  const ws = useWorkspace()
  const run = (p: Promise<void>) => void p.catch((e) => ws.notify(`できませんでした: ${e}`))
  return (
    <>
      <p>
        データはこのMacの <code>{folder.path}</code> に、ファイルとして保存されます。
        ほかのアプリやエージェントが書き換えると、自動で取り込みます。
      </p>
      <p>
        <button type="button" onClick={() => run(folder.open())}>フォルダを開く</button>{' '}
        <button type="button" onClick={() => run(folder.choose(() => ws.settle()))}>
          別のフォルダにする…
        </button>
      </p>
      <p><small>いまのファイルは元のフォルダに残り、移動はしません。選ぶとアプリを開き直します。</small></p>
    </>
  )
}

function HomeScreen() {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onInstallChange(() => bump(undefined)), [])
  if (isInstalled()) return null
  const ios = /iPhone|iPad/.test(navigator.userAgent)
  return (
    <>
      <h2>ホーム画面に追加</h2>
      <p>アプリのように単独の画面で開けます。一度開けば、オフラインでも使えます。</p>
      {canPrompt() ? (
        <button type="button" onClick={() => void promptInstall()}>ホーム画面に追加する</button>
      ) : ios ? (
        <p>
          Safariの共有ボタンから「ホーム画面に追加」を選んでください。
          追加したアプリのデータはSafariとは別になり、いまのデータは引き継がれません。
        </p>
      ) : (
        <p>ブラウザのメニューから「ホーム画面に追加」か「インストール」を選んでください。</p>
      )}
    </>
  )
}

function BrowserStorage() {
  const ws = useWorkspace()
  const [asking, setAsking] = useState(false)
  return (
    <>
      <p>
        このWeb版のデータは、このブラウザのlocalStorageにだけ保存されます。
        サーバーには送られず、ブラウザのサイトデータを消すと一緒に消えます。
      </p>
      {asking ? (
        <p class="confirm">
          いま入っているデータはすべて消えます。元に戻せません。{' '}
          <button
            type="button"
            class="danger"
            onClick={async () => {
              setAsking(false)
              await ws.replaceAll(sampleFiles())
              ws.notify('サンプルデータに入れ替えました。')
            }}
          >
            消して入れ替える
          </button>{' '}
          <button type="button" onClick={() => setAsking(false)}>やめる</button>
        </p>
      ) : (
        <button type="button" onClick={() => setAsking(true)}>サンプルデータに入れ替える…</button>
      )}
    </>
  )
}
