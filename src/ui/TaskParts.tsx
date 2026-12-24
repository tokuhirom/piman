import { useState } from 'preact/hooks'
import { addDays, formatDate, isDate, today } from '../core/dates'
import { STATUS_LABEL, type Status, type Task } from '../core/tasks'
import { fileHash } from '../state/workspace'
import { useWorkspace } from './context'
import { Popover } from './Popover'

export const statusLabel = (s: string) => STATUS_LABEL[s as Status] ?? s

/** 棚上げは見直し日とセットでしか行えないようにする */
export function ShelveButton({ task, label = '棚上げ' }: { task: Task; label?: string }) {
  const ws = useWorkspace()
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const now = today()
  const shelve = (review: string) => {
    setAt(null)
    ws.setTaskMeta(task.path, { status: 'shelved', review })
  }
  const options: [string, number][] = [
    ['明日', 1],
    ['3日後', 3],
    ['1週間後', 7],
    ['1か月後', 30],
  ]
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          setAt({ x: box.left, y: box.bottom + 4 })
        }}
      >
        {label}
      </button>
      {at && (
        <Popover {...at} onClose={() => setAt(null)} label="見直し日を選ぶ">
          <p class="popover-title">いつ見直しますか</p>
          {options.map(([text, n]) => (
            <button type="button" key={n} onClick={() => shelve(addDays(now, n))}>
              {text}
              <small>{n > 1 ? formatDate(addDays(now, n)) : ''}</small>
            </button>
          ))}
          <form
            class="menu-date"
            onSubmit={(e) => {
              e.preventDefault()
              const value = new FormData(e.currentTarget).get('date') as string
              if (isDate(value)) shelve(value)
            }}
          >
            <input type="date" name="date" required min={addDays(now, 1)} aria-label="見直し日" />
            <button type="submit">決定</button>
          </form>
        </Popover>
      )}
    </>
  )
}

export function TaskDates({ task }: { task: Task }) {
  const now = today()
  const open = task.status !== 'done'
  return (
    <>
      {task.due && (
        <span class={`due${open && task.due < now ? ' late' : open && task.due === now ? ' now' : ''}`}>
          {open && task.due < now ? '期限切れ ' : '締め切り '}
          {formatDate(task.due)}
        </span>
      )}
      {task.status === 'shelved' && (
        <span class={!task.review || task.review <= now ? 'review now' : 'review'}>
          {task.review ? `見直し ${formatDate(task.review)}` : '見直し日なし'}
        </span>
      )}
    </>
  )
}

export function TaskRow({ task }: { task: Task }) {
  const ws = useWorkspace()
  const set = (status: Status) => ws.setTaskMeta(task.path, { status, review: null })
  const done = task.status === 'done'
  return (
    <li class="task">
      <input
        type="checkbox"
        checked={done}
        aria-label={`「${task.title}」を完了にする`}
        onChange={() => set(done ? 'inbox' : 'done')}
      />
      <div class="task-main">
        <a href={fileHash(task.path)}>{task.title}</a>
        <div class="task-dates">
          <TaskDates task={task} />
        </div>
      </div>
      {!done && (
        <div class="task-actions">
          {task.status !== 'doing' && (
            <button type="button" onClick={() => set('doing')}>始める</button>
          )}
          <ShelveButton task={task} label={task.status === 'shelved' ? '見直し日' : '棚上げ'} />
        </div>
      )}
    </li>
  )
}

export function TaskSection({ title, tasks, empty }: { title: string; tasks: Task[]; empty?: string }) {
  if (!tasks.length && !empty) return null
  return (
    <section class="task-section">
      <h2>
        {title} {tasks.length > 0 && <small>{tasks.length}</small>}
      </h2>
      {tasks.length ? (
        <ul class="tasks">{tasks.map((t) => <TaskRow key={t.path} task={t} />)}</ul>
      ) : (
        <p class="empty">{empty}</p>
      )}
    </section>
  )
}

/** 思いついたことをすぐ入れるための1行入力 */
export function QuickAdd({ placeholder, onAdd }: { placeholder: string; onAdd: (title: string) => void }) {
  const [value, setValue] = useState('')
  return (
    <form
      class="quick-add"
      onSubmit={(e) => {
        e.preventDefault()
        if (!value.trim()) return
        onAdd(value.trim())
        setValue('')
      }}
    >
      <input
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onInput={(e) => setValue(e.currentTarget.value)}
      />
      <button type="submit" disabled={!value.trim()}>追加</button>
    </form>
  )
}
