import { describe, expect, it, vi } from 'vitest'
import { parseDoc, serializeDoc, toFileName } from '../src/core/doc'
import { parseSchedule } from '../src/core/schedule'
import { dailyTasks, STATUS_LABEL, toTask, type Task } from '../src/core/tasks'
import { Workspace } from '../src/state/workspace'
import type { FileStore } from '../src/storage/types'
import shared from './fixtures/shared.json'

// 同じデータを cli/src/tests.rs でも使い、CLIと判定や形式がずれないようにする
describe('CLIと共通のデータ', () => {
  it('statusの種類と表示', () => expect(STATUS_LABEL).toEqual(shared.statuses))

  it.each(shared.fileNames)('ファイル名: %j', (title, name) => expect(toFileName(title)).toBe(name))

  it.each(shared.tasks)('タスクの読み方: $content', ({ content, ...expected }) => {
    expect(toTask(parseDoc('tasks/a.md', content))).toEqual({ path: 'tasks/a.md', title: 'a', ...expected })
  })

  it('デイリーページのタスク', () => {
    const { today, tasks, ...expected } = shared.daily
    const all = Object.entries(tasks).map(([title, meta]) =>
      toTask(parseDoc(`tasks/${title}.md`, `---\n${meta}\n---\n`)),
    )
    const names = (l: Task[]) => l.map((t) => t.title)
    const r = dailyTasks(all, today, today)
    expect({ attention: names(r.attention), doing: names(r.doing), unsorted: names(r.unsorted) }).toEqual(expected)
  })

  it.each(shared.schedules)('予定の読み方: $content', ({ content, ...expected }) =>
    expect(parseSchedule(content)).toEqual(expected),
  )

  it.each(shared.newTasks)('新しいタスク: $title', async ({ title, existing, path, content }) => {
    const store: FileStore = {
      readAll: async () => existing.map((p) => ({ path: p, content: '', rev: '1' })),
      read: async () => null,
      write: async () => '1',
      rename: async () => {},
      remove: async () => {},
      watch: () => () => {},
    }
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('window', { setTimeout: () => 0 })
    const ws = new Workspace(store)
    await ws.load()
    expect(ws.createTask(title)).toBe(path)
    const actual = serializeDoc(ws.doc(path))
      .replace(/\d{8}-[a-z0-9]{1,6}\n/, '{id}\n')
      .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d/g, '{time}')
    expect(actual).toBe(content)
  })
})
