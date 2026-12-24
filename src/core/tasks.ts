import { addDays, isDate } from './dates'
import { getMeta, titleOf, type Doc } from './doc'

export const STATUSES = ['inbox', 'doing', 'shelved', 'done'] as const
export type Status = (typeof STATUSES)[number]
export const STATUS_LABEL: Record<Status, string> = {
  inbox: 'inbox',
  doing: '実行中',
  shelved: '棚上げ',
  done: '完了',
}

export interface Task {
  path: string
  title: string
  /** 知らない値もそのまま持つ */
  status: string
  due: string | null
  review: string | null
  updated: string
}

export function toTask(doc: Doc): Task {
  const date = (key: string) => {
    const v = getMeta(doc.meta, key)?.slice(0, 10)
    return isDate(v) ? v : null
  }
  return {
    path: doc.path,
    title: titleOf(doc.path),
    status: getMeta(doc.meta, 'status') ?? 'inbox',
    due: date('due'),
    review: date('review'),
    updated: getMeta(doc.meta, 'updated') ?? '',
  }
}

/** 締め切りが何日以内なら「近い」とみなすか */
export const DUE_SOON_DAYS = 3

export interface DailyTasks {
  attention: Task[]
  doing: Task[]
  inbox: Task[]
}

const byUrgency = (a: Task, b: Task) =>
  (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title, 'ja')

/** デイリーページに出すタスク。同じタスクは1か所にだけ出す */
export function dailyTasks(tasks: Task[], date: string, today: string): DailyTasks {
  const open = tasks.filter((t) => t.status !== 'done')
  if (date !== today) {
    const attention = open.filter(
      (t) => t.due === date || (t.status === 'shelved' && t.review === date),
    )
    return { attention: attention.sort(byUrgency), doing: [], inbox: [] }
  }
  const limit = addDays(today, DUE_SOON_DAYS)
  const needsAttention = (t: Task) =>
    (t.due !== null && t.due <= limit) ||
    // 見直し日のない棚上げは二度と出てこなくなるので、ここで拾う
    (t.status === 'shelved' && (t.review === null || t.review <= today))
  const rest = open.filter((t) => !needsAttention(t))
  return {
    attention: open.filter(needsAttention).sort(byUrgency),
    doing: rest.filter((t) => t.status === 'doing').sort(byUrgency),
    inbox: rest.filter((t) => t.status === 'inbox').sort(byUrgency),
  }
}
