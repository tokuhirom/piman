import { getMeta, parseDoc, serializeDoc, setMeta, type Meta } from './doc'

/** 最初の公開版のキー名と、いまのキー名 */
export const OLD_KEYS: Record<string, string> = {
  id: 'task_id',
  due: 'due_date',
  review: 'review_date',
  updated: 'modified',
}
export const OLD_STATUS: Record<string, string> = {
  inbox: 'icebox',
  doing: 'in-progress',
  shelved: 'on-hold',
}

/** TaskMD Shelfに合わせる前の、最初の公開版の形式を書き直す（docs/adr/0011） */
export function migrateFile(path: string, content: string): string {
  if (!/^(tasks|notes)\/.*\.md$/.test(path)) return content
  const doc = parseDoc(path, content)
  const task = path.startsWith('tasks/')
  let meta: Meta = doc.meta.map((e) => {
    const to = e.key && (task || e.key === 'updated') ? OLD_KEYS[e.key] : undefined
    if (!to || doc.meta.some((o) => o.key === to)) return e
    return { key: to, raw: to + e.raw.slice(e.key!.length) }
  })
  const status = task && OLD_STATUS[getMeta(meta, 'status') ?? '']
  if (status) meta = setMeta(meta, 'status', status)
  const changed = meta.some((e, i) => e.raw !== doc.meta[i]?.raw)
  return changed ? serializeDoc({ ...doc, meta }) : content
}
