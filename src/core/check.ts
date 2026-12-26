import { isDate } from './dates'
import { escapeFileName, getMeta, parseDoc, titleOf, type Meta } from './doc'
import { OLD_KEYS, OLD_STATUS } from './migrate'
import { getMetaDate, needsReviewDate, STATUSES } from './tasks'

export interface Problem {
  path: string
  message: string
}

/** エージェントなどが直接書いたファイルから、形式の間違いを探す。中身は書き換えない */
export function checkFiles(files: Iterable<{ path: string; content: string }>): Problem[] {
  const problems: Problem[] = []
  const ids = new Map<string, string>()
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1))
  for (const { path, content } of sorted) {
    const add = (message: string) => problems.push({ path, message })
    if (path.startsWith('schedule/')) checkSchedule(path, content, add)
    else {
      checkName(path, add)
      if (!path.endsWith('.md')) continue
      const { meta } = parseDoc(path, content)
      checkMeta(content, meta, add)
      if (path.startsWith('tasks/')) checkTask(path, meta, ids, add)
    }
  }
  return problems
}

type Add = (message: string) => void

function checkName(path: string, add: Add) {
  const title = titleOf(path)
  if (path.startsWith('daily/')) {
    if (!isDate(title)) add('ファイル名を YYYY-MM-DD.md の形にしてください')
    return
  }
  const name = escapeFileName(title)
  if (name !== title.normalize('NFC'))
    add(`ファイル名にリンクなどで特別な意味を持つ文字か、余分な空白があります。「${name}」に変えてください`)
}

function checkMeta(content: string, meta: Meta, add: Add) {
  // 本文が区切り線で始まることもあるので、次の行が項目に見えるときだけ指摘する
  if (!meta.length && /^\uFEFF?---\r?\n[\w-]+:/.test(content))
    add('frontmatterが閉じられていません。項目のあとに --- の行を書いてください')
  const keys = meta.flatMap((e) => e.key ?? [])
  for (const key of new Set(keys))
    if (keys.filter((k) => k === key).length > 1) add(`${key} が2回以上書かれています`)
}

function checkTask(path: string, meta: Meta, ids: Map<string, string>, add: Add) {
  const has = (key: string) => meta.some((e) => e.key === key)
  for (const [old, key] of Object.entries(OLD_KEYS))
    if (has(old) && !has(key)) add(`${old} ではなく ${key} と書いてください`)

  const id = getMeta(meta, 'task_id')
  if (id === null) {
    if (!has('id')) add('task_id がありません')
  } else if (ids.has(id)) add(`task_id が ${ids.get(id)} と重複しています`)
  else ids.set(id, path)

  const status = getMeta(meta, 'status') ?? 'icebox'
  if (!(STATUSES as readonly string[]).includes(status)) {
    const now = OLD_STATUS[status]
    add(
      now
        ? `status の ${status} は ${now} と書いてください`
        : `status の ${status} は使えません。${STATUSES.join('、')} のどれかにしてください`,
    )
  }

  for (const key of ['due_date', 'review_date', 'created', 'modified']) {
    const value = getMeta(meta, key)
    if (value !== null && getMetaDate(meta, key) === null)
      add(`${key} の ${value} を日付として読めません。YYYY-MM-DD で書いてください`)
  }
  for (const key of ['created', 'modified'])
    if (getMeta(meta, key) === null && !(key === 'modified' && has('updated')))
      add(`${key} がありません`)

  const review = getMeta(meta, 'review_date')
  if (needsReviewDate(status) && review === null && !has('review'))
    add(`status が ${status} のときは review_date が必要です`)
  if (['in-progress', 'done', 'cancelled'].includes(status) && review !== null)
    add(`status が ${status} のときは review_date を消してください`)

  // YAMLでは # から後ろがコメントになり、タグが黙って消える
  for (const [key, mark] of [['tags', '#'], ['contexts', '@']]) {
    const raw = meta.find((e) => e.key === key)?.raw
    if (raw && new RegExp(`(?:^[\\w-]+:\\s*|[\\[,]\\s*|^\\s*-\\s+)["']?${mark}[^\\s${mark}]`, 'm').test(raw))
      add(`${key} には ${mark} を付けないでください`)
  }
}

function checkSchedule(path: string, content: string, add: Add) {
  const date = path.replace(/^schedule\/|\.json$/g, '')
  if (!isDate(date)) add('ファイル名を YYYY-MM-DD.json の形にしてください')
  let data: { date?: unknown; events?: unknown } | null
  try {
    data = JSON.parse(content)
  } catch (e) {
    add(`JSONとして読めません: ${(e as Error).message}`)
    return
  }
  if (!Array.isArray(data?.events)) {
    add('events の配列がありません')
    return
  }
  if (data.date !== date) add('date がファイル名の日付と違います')
  const text = (v: unknown) => typeof v === 'string' && v !== ''
  const seen = new Set<unknown>()
  data.events.forEach((e: Record<string, unknown> | null, i) => {
    const at = `events[${i}]`
    if (!text(e?.id) || !text(e?.title)) {
      add(`${at} に id か title がありません（どちらも空でない文字列にします）`)
      return
    }
    const { id, links } = e!
    if (seen.has(id)) add(`${at} の id が重複しています: ${id}`)
    seen.add(id)
    for (const key of ['start', 'end']) {
      const v = e![key]
      // 終日の予定には時刻がない
      if (v !== undefined && v !== null && v !== '' && !(text(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v as string)))
        add(`${at} の ${key} は 09:00 の形で書いてください`)
    }
    if (links === undefined || links === null) return
    if (!Array.isArray(links)) add(`${at} の links は配列にしてください`)
    else if (!links.every((l) => text(l?.url))) add(`${at} の links に url のないものがあります`)
  })
}
