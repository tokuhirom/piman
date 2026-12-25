import { useState } from 'preact/hooks'
import { addDays, formatDate, isDate, today } from '../core/dates'
import { isClosed, needsReviewDate, STATUS_LABEL, type Status, type Task } from '../core/tasks'
import { fileHash } from '../state/workspace'
import { useWorkspace } from './context'
import { Popover } from './Popover'

interface LaterProps {
  task: Task
  label: string
  /** 行き先を固定する。省略すると、開いてから選べる */
  status?: Status
}

/** 今日やらないタスクを片づける。見直し日とセットでしか行えない */
export function LaterButton({ task, label, status }: LaterProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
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
      {at && <LaterForm {...at} task={task} status={status} onClose={() => setAt(null)} />}
    </>
  )
}

const LATER: Status[] = ['planned', 'on-hold', 'icebox']
const DAYS: [string, number][] = [
  ['明日', 1],
  ['3日後', 3],
  ['1週間後', 7],
  ['1か月後', 30],
]

function LaterForm(props: {
  x: number
  y: number
  task: Task
  status?: Status
  onClose: () => void
}) {
  const { task, onClose } = props
  const ws = useWorkspace()
  const now = today()
  // 手を付けたものは保留、まだのものは着手待ちにするのが普通
  const usual: Status = ['in-progress', 'on-hold'].includes(task.status) ? 'on-hold' : 'planned'
  const [status, setStatus] = useState<Status>(props.status ?? usual)
  const [waiting, setWaiting] = useState(task.waitingFor ?? '')
  const save = (review: string) => {
    onClose()
    ws.setTaskMeta(task.path, {
      status,
      review_date: review,
      ...(status === 'on-hold' && { waiting_for: waiting.trim() || null }),
    })
  }
  return (
    <Popover x={props.x} y={props.y} onClose={onClose} label="見直し日を選ぶ">
      {!props.status && (
        <div class="choice" role="radiogroup" aria-label="状態">
          {LATER.map((s) => (
            <label key={s}>
              <input type="radio" name="later" checked={status === s} onChange={() => setStatus(s)} />
              {STATUS_LABEL[s]}
            </label>
          ))}
        </div>
      )}
      {status === 'on-hold' && (
        <input
          value={waiting}
          placeholder="待っていること（任意）"
          aria-label="待っていること"
          onInput={(e) => setWaiting(e.currentTarget.value)}
        />
      )}
      <p class="popover-title">いつ見直しますか</p>
      {DAYS.map(([text, n]) => (
        <button type="button" key={n} onClick={() => save(addDays(now, n))}>
          {text}
          <small>{n > 1 ? formatDate(addDays(now, n)) : ''}</small>
        </button>
      ))}
      <form
        class="menu-date"
        onSubmit={(e) => {
          e.preventDefault()
          const value = new FormData(e.currentTarget).get('date') as string
          if (isDate(value)) save(value)
        }}
      >
        <input type="date" name="date" required min={addDays(now, 1)} aria-label="見直し日" />
        <button type="submit">決定</button>
      </form>
    </Popover>
  )
}

export function TaskDates({ task }: { task: Task }) {
  const now = today()
  const open = !isClosed(task)
  const { due, review } = task
  return (
    <>
      {due && (
        <span class={`due${open && due < now ? ' late' : open && due === now ? ' now' : ''}`}>
          {open && due < now ? '期限切れ ' : '締め切り '}
          {formatDate(due)}
        </span>
      )}
      {(needsReviewDate(task.status) || (task.status === 'icebox' && review)) && (
        <span class={!review || review <= now ? 'review now' : 'review'}>
          {review ? `見直し ${formatDate(review)}` : '見直し日なし'}
        </span>
      )}
      {task.status === 'on-hold' && task.waitingFor && <span>待ち: {task.waitingFor}</span>}
      {task.contexts.map((c) => <span key={c}>{c}</span>)}
      {task.tags.map((t) => (
        <a key={t} class="tag" href={`#/search?q=${encodeURIComponent('#' + t)}`}>#{t}</a>
      ))}
    </>
  )
}

export function TaskRow({ task }: { task: Task }) {
  const ws = useWorkspace()
  const set = (status: Status) => ws.setTaskMeta(task.path, { status, review_date: null })
  const done = task.status === 'done'
  return (
    <li class="task">
      <input
        type="checkbox"
        checked={done}
        aria-label={`「${task.title}」を完了にする`}
        onChange={() => set(done ? 'in-progress' : 'done')}
      />
      <div class="task-main">
        <a href={fileHash(task.path)}>{task.title}</a>
        <div class="task-dates">
          <TaskDates task={task} />
        </div>
      </div>
      {!isClosed(task) && (
        <div class="task-actions">
          {task.status !== 'in-progress' && (
            <button type="button" onClick={() => set('in-progress')}>始める</button>
          )}
          <LaterButton task={task} label="あとで" />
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
