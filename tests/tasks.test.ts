import { describe, expect, it } from 'vitest'
import { addDays, expandRelativeDates, isDate } from '../src/core/dates'
import { getMetaList, parseDoc, serializeDoc, setMetaList } from '../src/core/doc'
import { migrateFile } from '../src/core/migrate'
import { parseSchedule } from '../src/core/schedule'
import { dailyTasks, type Task } from '../src/core/tasks'

const task = (title: string, p: Partial<Task>): Task => ({
  path: `tasks/${title}.md`, title, status: 'icebox', due: null, review: null,
  waitingFor: null, tags: [], contexts: [], modified: '', ...p,
})
const T = '2026-12-25'

describe('デイリーページのタスク', () => {
  const tasks = [
    task('期限切れ', { status: 'in-progress', due: '2026-12-20' }),
    task('3日後', { due: '2026-12-28' }),
    task('4日後', { due: '2026-12-29' }),
    task('保留の見直し日', { status: 'on-hold', review: T }),
    task('検討中の見直し日', { status: 'icebox', review: T }),
    task('着手待ち', { status: 'planned', review: '2027-01-10' }),
    task('検討中で見直しは先', { status: 'icebox', review: '2027-02-01' }),
    task('着手待ちで見直し日なし', { status: 'planned' }),
    task('完了', { status: 'done', due: T }),
    task('中止', { status: 'cancelled', due: T, review: T }),
    task('実行中', { status: 'in-progress', review: '2026-12-01' }),
  ]
  const names = (l: Task[]) => l.map((t) => t.title)

  it('今日は、締め切りの近いものと見直しが来たものを1か所にだけ出す', () => {
    const r = dailyTasks(tasks, T, T)
    expect(names(r.attention).sort()).toEqual(
      ['期限切れ', '3日後', '保留の見直し日', '検討中の見直し日', '着手待ちで見直し日なし'].sort(),
    )
    expect(names(r.doing)).toEqual(['実行中'])
    expect(names(r.unsorted)).toEqual(['4日後'])
  })

  it('ほかの日は、その日の締め切りと見直しだけを出す', () => {
    expect(names(dailyTasks(tasks, '2027-01-10', T).attention)).toEqual(['着手待ち'])
  })
})

describe('旧形式からの移行', () => {
  const old = (status: string) =>
    `---\nid: x1\nstatus: ${status}\ndue: 2026-12-28\nreview: 2027-01-05\nmemo: 残す\nupdated: 2026-12-25T08:00:00+09:00\n---\n\n- [ ] 本文 ^abc123\n`

  it('キー名とstatusだけを、順序を保って書き直す', () => {
    const next = migrateFile('tasks/a.md', old('shelved'))
    expect(next).toBe(
      '---\ntask_id: x1\nstatus: on-hold\ndue_date: 2026-12-28\nreview_date: 2027-01-05\nmemo: 残す\nmodified: 2026-12-25T08:00:00+09:00\n---\n\n- [ ] 本文 ^abc123\n',
    )
    expect(migrateFile('tasks/a.md', next)).toBe(next)
    expect(migrateFile('tasks/a.md', old('inbox'))).toContain('status: icebox')
    expect(migrateFile('tasks/a.md', old('doing'))).toContain('status: in-progress')
    expect(migrateFile('tasks/a.md', old('waiting'))).toContain('status: waiting')
  })

  it('メモは更新日時のキーだけを変え、日記には触れない', () => {
    const next = migrateFile('notes/調査/a.md', old('doing'))
    expect(next).toBe(old('doing').replace('updated:', 'modified:'))
    expect(migrateFile('daily/2026-12-25.md', old('doing'))).toBe(old('doing'))
  })
})

describe('リストの項目', () => {
  const list = (yaml: string) => getMetaList(parseDoc('a.md', `---\n${yaml}\n---\n`).meta, 'tags')
  it.each([
    ['tags: 仕事', ['仕事']],
    ['tags: [仕事, "a, b", \'c\']', ['仕事', 'a, b', 'c']],
    ['tags:\n  - 仕事\n  - b # 注', ['仕事', 'b']],
    ['tags: []', []],
    ['tags:', []],
    ['status: icebox', []],
  ])('%s', (yaml, expected) => expect(list(yaml)).toEqual(expected))

  it('値を変えても、下のコメントアウトされた項目を消さない', () => {
    const doc = parseDoc('a.md', '---\ntags: []\n# estimate: 2h\nstatus: icebox\n---\n')
    const save = (tags: string[]) => serializeDoc({ ...doc, meta: setMetaList(doc.meta, 'tags', tags) })
    expect(save(['仕事', 'a, b'])).toBe('---\ntags: [仕事, "a, b"]\n# estimate: 2h\nstatus: icebox\n---\n')
    expect(save([])).toBe('---\n# estimate: 2h\nstatus: icebox\n---\n')
  })
})

it('日付の計算', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(isDate('2026-02-30')).toBe(false)
  expect(expandRelativeDates('提出 @明日', T)).toBe('提出 @2026-12-26')
  expect(expandRelativeDates('a@明日 @明日中', T)).toBe('a@明日 @明日中')
})

it('予定は時刻順に並べ、壊れたものだけを飛ばす', () => {
  const r = parseSchedule(JSON.stringify({
    events: [{ id: 'b', title: 'B', start: '15:00' }, { title: 'idなし' }, { id: 'a', title: 'A', start: '09:00' }],
  }))
  expect(r.events.map((e) => e.title)).toEqual(['A', 'B'])
  expect(r.error).toBe(true)
  expect(parseSchedule('{').error).toBe(true)
})
