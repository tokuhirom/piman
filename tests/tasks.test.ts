import { describe, expect, it } from 'vitest'
import { addDays, expandRelativeDates, isDate } from '../src/core/dates'
import { parseSchedule } from '../src/core/schedule'
import { dailyTasks, type Task } from '../src/core/tasks'

const task = (title: string, p: Partial<Task>): Task => ({
  path: `tasks/${title}.md`, title, status: 'inbox', due: null, review: null, updated: '', ...p,
})
const T = '2026-12-25'

describe('デイリーページのタスク', () => {
  const tasks = [
    task('期限切れ', { status: 'doing', due: '2026-12-20' }),
    task('3日後', { due: '2026-12-28' }),
    task('4日後', { due: '2026-12-29' }),
    task('見直し日', { status: 'shelved', review: T }),
    task('棚上げ中', { status: 'shelved', review: '2027-01-10' }),
    task('棚上げで見直し日なし', { status: 'shelved' }),
    task('完了', { status: 'done', due: T }),
    task('実行中', { status: 'doing' }),
  ]
  const names = (l: Task[]) => l.map((t) => t.title)

  it('今日は、締め切りの近いものと見直しが来たものを1か所にだけ出す', () => {
    const r = dailyTasks(tasks, T, T)
    expect(names(r.attention).sort()).toEqual(['期限切れ', '3日後', '見直し日', '棚上げで見直し日なし'].sort())
    expect(names(r.doing)).toEqual(['実行中'])
    expect(names(r.inbox)).toEqual(['4日後'])
  })

  it('ほかの日は、その日の締め切りと見直しだけを出す', () => {
    expect(names(dailyTasks(tasks, '2027-01-10', T).attention)).toEqual(['棚上げ中'])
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
