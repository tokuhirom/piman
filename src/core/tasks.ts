import { addDays, isDate } from './dates'
import { getMeta, getMetaList, titleOf, type Doc, type Meta } from './doc'

/** キー名とstatusは TaskMD Shelf に合わせる（docs/adr/0011） */
export const STATUSES = ['icebox', 'planned', 'in-progress', 'on-hold', 'done', 'cancelled'] as const
export type Status = (typeof STATUSES)[number]
export const STATUS_LABEL: Record<Status, string> = {
  icebox: '検討中',
  planned: '着手待ち',
  'in-progress': '実行中',
  'on-hold': '保留',
  done: '完了',
  cancelled: '中止',
}

export interface Task {
  path: string
  title: string
  /** 知らない値もそのまま持つ */
  status: string
  due: string | null
  review: string | null
  waitingFor: string | null
  tags: string[]
  contexts: string[]
  modified: string
}

/** 日付の項目。時刻が付いていても、日付だけを使う */
export function getMetaDate(meta: Meta, key: string): string | null {
  const v = getMeta(meta, key)?.slice(0, 10)
  return isDate(v) ? v : null
}

export function toTask({ path, meta }: Doc): Task {
  return {
    path,
    title: titleOf(path),
    status: getMeta(meta, 'status') ?? 'icebox',
    due: getMetaDate(meta, 'due_date'),
    review: getMetaDate(meta, 'review_date'),
    waitingFor: getMeta(meta, 'waiting_for'),
    tags: getMetaList(meta, 'tags'),
    contexts: getMetaList(meta, 'contexts'),
    modified: getMeta(meta, 'modified') ?? '',
  }
}

export const isClosed = (t: Task) => t.status === 'done' || t.status === 'cancelled'

/** 見直し日なしでは入れないstatus */
export const needsReviewDate = (status: string) => status === 'planned' || status === 'on-hold'

/** 入れただけで、いつ見直すかも決めていないタスク */
export const isUnsorted = (t: Task) => t.status === 'icebox' && t.review === null

/** 検索で題名と一緒に調べる文字列。本文と同じ #タグ の書き方で探せるようにする */
export const taskSearchText = (t: Task) =>
  [t.title, ...t.tags.map((tag) => `#${tag}`), ...t.contexts, t.waitingFor ?? ''].join(' ')

/** 締め切りが何日以内なら「近い」とみなすか */
export const DUE_SOON_DAYS = 3

export interface DailyTasks {
  attention: Task[]
  doing: Task[]
  unsorted: Task[]
}

const byUrgency = (a: Task, b: Task) =>
  (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title, 'ja')

/** デイリーページに出すタスク。同じタスクは1か所にだけ出す */
export function dailyTasks(tasks: Task[], date: string, today: string): DailyTasks {
  const open = tasks.filter((t) => !isClosed(t))
  const waiting = (t: Task) => needsReviewDate(t.status) || t.status === 'icebox'
  if (date !== today) {
    const attention = open.filter((t) => t.due === date || (waiting(t) && t.review === date))
    return { attention: attention.sort(byUrgency), doing: [], unsorted: [] }
  }
  const limit = addDays(today, DUE_SOON_DAYS)
  const needsAttention = (t: Task) =>
    (t.due !== null && t.due <= limit) ||
    (waiting(t) && t.review !== null && t.review <= today) ||
    // 見直し日のない着手待ちや保留は二度と出てこなくなるので、ここで拾う
    (needsReviewDate(t.status) && t.review === null)
  const rest = open.filter((t) => !needsAttention(t))
  return {
    attention: open.filter(needsAttention).sort(byUrgency),
    doing: rest.filter((t) => t.status === 'in-progress').sort(byUrgency),
    unsorted: rest.filter(isUnsorted).sort(byUrgency),
  }
}
