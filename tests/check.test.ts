import { describe, expect, it } from 'vitest'
import { checkFiles } from '../src/core/check'
import { newNote, newTask } from '../src/core/create'
import { serializeDoc } from '../src/core/doc'
import { sampleFiles } from '../src/state/sample'

const check = (path: string, content: string) => checkFiles([{ path, content }]).map((p) => p.message)
const task = (lines: string) =>
  check(
    'tasks/a.md',
    `---\ntask_id: x1\ncreated: 2026-12-25T08:20:00+09:00\nmodified: 2026-12-25T08:20:00+09:00\n${lines}\n---\n`,
  )

describe('タスクの形式', () => {
  it('pimanが作るファイルとサンプルには、間違いがない', () => {
    const files = [newTask('tasks/a.md', 'a'), newNote('notes/b.md', 'b')]
    expect(checkFiles(files.map((d) => ({ path: d.path, content: serializeDoc(d) })))).toEqual([])
    const samples = Object.entries(sampleFiles()).map(([path, content]) => ({ path, content }))
    expect(checkFiles(samples)).toEqual([])
  })

  it.each([
    ['status: planned', 'review_date が必要'],
    ['status: on-hold\nreview_date:', 'review_date が必要'],
    ['status: done\nreview_date: 2026-12-25', 'review_date を消して'],
    ['status: doing', 'in-progress と書いて'],
    ['status: todo', 'todo は使えません'],
    ['due_date: 2026/12/25', 'due_date の 2026/12/25 を日付として'],
    ['due_date: 2026-02-30', 'due_date の 2026-02-30 を日付として'],
    ['due: 2026-12-25', 'due ではなく due_date'],
    ['due_date: 2026-12-25\ndue_date: 2026-12-26', '2回以上'],
    ['tags: [a, #b]', 'tags には #'],
    ['tags: "#a"', 'tags には #'],
    ['tags:\n  - #a', 'tags には #'],
    ['contexts: ["@home"]', 'contexts には @'],
  ])('%s', (lines, message) => {
    expect(task(lines)).toEqual([expect.stringContaining(message)])
  })

  it.each([
    'status: planned\nreview_date: 2026-12-25',
    'due_date: "2026-12-25" # 締め切り',
    'tags: [a, C#] # コメント',
    'tags:\n  - a\ncontexts: home',
    'priority: high',
  ])('正しい: %s', (lines) => expect(task(lines)).toEqual([]))

  it('項目がないことと、IDの重複を見つける', () => {
    expect(check('tasks/a.md', '- 本文だけ\n')).toEqual([
      'task_id がありません', 'created がありません', 'modified がありません',
    ])
    expect(check('tasks/a.md', '---\ntask_id: x\n\n- 本文\n')[0]).toContain('閉じられていません')
    const doc = serializeDoc(newTask('tasks/a.md', 'a'))
    expect(checkFiles([{ path: 'tasks/b.md', content: doc }, { path: 'tasks/a.md', content: doc }])).toEqual([
      { path: 'tasks/b.md', message: 'task_id が tasks/a.md と重複しています' },
    ])
  })
})

it('ファイル名の間違いを見つける', () => {
  expect(check('notes/調査/C#の話.md', '')).toEqual([expect.stringContaining('「C＃の話」')])
  expect(check('notes/a:b.html', '<p>')).toEqual([expect.stringContaining('「a：b」')])
  expect(check('daily/12-25.md', '')).toEqual([expect.stringContaining('YYYY-MM-DD.md')])
  // Macの濁点を分けた名前は、間違いではない
  expect(check(`notes/${'ガ'.normalize('NFD')}.md`, '---\n\n区切り線で始まる\n')).toEqual([])
})

describe('予定の形式', () => {
  const schedule = (events: unknown, date = '2026-12-25') =>
    check('schedule/2026-12-25.json', JSON.stringify({ date, events }))

  it('正しいもの', () => {
    expect(
      schedule([
        { id: 'a', title: '会議', start: '09:00', end: '10:00', links: [{ label: 'Zoom', url: 'https://example.com' }] },
        { id: 'b', title: '終日' },
      ]),
    ).toEqual([])
  })

  it('間違い', () => {
    expect(check('schedule/2026-12-25.json', '{')).toEqual([expect.stringContaining('JSONとして')])
    expect(check('schedule/2026-12-25.json', 'null')).toEqual([expect.stringContaining('events の配列')])
    expect(schedule([], '2026-12-24')).toEqual([expect.stringContaining('date がファイル名')])
    expect(
      schedule([null, { id: 'a', title: 'x', start: '9:00' }, { id: 'a', title: 'y', links: [{ label: 'z' }] }]),
    ).toEqual([
      expect.stringContaining('events[0] に id か title'),
      expect.stringContaining('events[1] の start'),
      expect.stringContaining('events[2] の id が重複'),
      expect.stringContaining('events[2] の links'),
    ])
  })
})
