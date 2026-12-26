import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dataDir } from '../src/cli/files'
import { run } from '../src/cli/run'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'piman-cli-'))
  vi.useFakeTimers({ now: new Date(2026, 11, 25, 8, 20), toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true })
})

function piman(...args: string[]) {
  let out = ''
  let err = ''
  const code = run(args, '1.2.3', {
    env: { PIMAN_DATA_DIR: dir },
    out: (s) => (out += s),
    err: (s) => (err += s),
  })
  return { code, out, err }
}

function put(path: string, content: string | Uint8Array) {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), content)
}

describe('add', () => {
  it('ファイル名に使えない文字を置き換えて作り、パスを出す', () => {
    const r = piman('add', 'A/B', 'テスト #1')
    expect(r).toEqual({ code: 0, out: join(dir, 'tasks/A／B テスト ＃1.md') + '\n', err: '' })
    expect(readFileSync(r.out.trim(), 'utf8')).toMatch(
      /^---\ntask_id: 20261225-\w+\nstatus: icebox\ncreated: 2026-12-25T08:20:00\S+\nmodified: 2026-12-25T08:20:00\S+\n---\n$/,
    )
    expect(piman('check').code).toBe(0)
  })

  it('同じ名前があれば番号を付け、上書きしない', () => {
    put('tasks/memo.md', '元の内容')
    expect(piman('add', 'Memo').out).toContain('Memo (2).md')
    expect(readFileSync(join(dir, 'tasks/memo.md'), 'utf8')).toBe('元の内容')
    // 一時ファイルを残さない
    expect(readdirSync(join(dir, 'tasks')).sort()).toEqual(['Memo (2).md', 'memo.md'])
  })

  it('長い題名は、本文に全文を残す', () => {
    const title = 'あ'.repeat(100)
    expect(readFileSync(piman('add', title).out.trim(), 'utf8')).toContain(`\n- ${title}\n`)
  })

  it('名前が空なら作らない', () => {
    expect(piman('add', ' ').code).toBe(2)
    expect(readdirSync(dir)).toEqual([])
  })
})

describe('today', () => {
  beforeEach(() => {
    put('tasks/返事.md', '---\nstatus: on-hold\nreview_date: 2026-12-25\nwaiting_for: 連絡\n---\n')
    put('tasks/実装.md', '---\nstatus: in-progress\n---\n')
    put('tasks/先の話.md', '---\nstatus: planned\nreview_date: 2027-01-10\n---\n')
    put('tasks/思いつき.md', '')
    put('schedule/2026-12-25.json', '{"date":"2026-12-25","events":[{"id":"a","title":"定例","start":"10:00","end":"11:00"}]}')
  })

  it('予定とタスクを分けて出す', () => {
    expect(piman('today')).toEqual({
      code: 0,
      err: '',
      out: `2026-12-25（金）

予定
  10:00-11:00 定例

締め切り・見直し
  返事 [保留、見直し 今日、待ち: 連絡]

実行中
  実装 [実行中]

未仕分け
  思いつき [検討中]
`,
    })
  })

  it('--jsonで、同じ内容と読めなかったファイルを出す', () => {
    put('tasks/sjis.md', new Uint8Array([0x82, 0xa0]))
    const r = piman('today', '--json')
    const data = JSON.parse(r.out)
    expect(data).toMatchObject({
      date: '2026-12-25',
      dir,
      events: [{ id: 'a', title: '定例' }],
      attention: [{ path: 'tasks/返事.md', review: '2026-12-25' }],
      doing: [{ title: '実装' }],
      unsorted: [{ title: '思いつき' }],
    })
    expect(data.warnings).toEqual([expect.stringContaining('tasks/sjis.md')])
  })
})

describe('check', () => {
  it('間違いを1行ずつ出し、終了コードを1にする', () => {
    put('tasks/sub/a.md', '')
    put('daily/2026-12-25.md', new Uint8Array([0x82, 0xa0]))
    put('schedule/x.json', '{}')
    put('notes/図.png', '')
    const r = piman('check')
    expect(r.code).toBe(1)
    expect(r.out.trim().split('\n').map((l) => l.split(':')[0])).toEqual([
      'daily/2026-12-25.md', 'tasks/sub/a.md', 'schedule/x.json', 'schedule/x.json',
    ])
  })
})

it('使い方の間違いは、終了コードを2にする', () => {
  for (const args of [[], ['nope'], ['--nope'], ['check', '--json'], ['today', 'x']])
    expect(piman(...args).code, args.join(' ')).toBe(2)
  expect(piman('--version').out).toBe('1.2.3\n')
  expect(piman('--help').code).toBe(0)
})

it('保存フォルダが見つからないときは、作らずに止まる', () => {
  dir = join(dir, 'none')
  for (const args of [['add', 'a'], ['today'], ['check']]) {
    const r = piman(...args)
    expect(r.code).toBe(2)
    expect(r.err).toContain('保存フォルダがありません')
  }
  dir = join(dir, '..')
  expect(readdirSync(dir)).toEqual([])
})

it('保存フォルダを、環境変数、アプリの設定、既定の順に決める', () => {
  const env = { HOME: dir }
  expect(dataDir(env, 'darwin')).toBe(join(dir, 'piman'))
  put('Library/Application Support/io.github.tokuhirom.piman/settings.json', '{"data_dir":"/Volumes/x"}')
  expect(dataDir(env, 'darwin')).toBe('/Volumes/x')
  expect(dataDir({ ...env, PIMAN_DATA_DIR: '/y' }, 'darwin')).toBe('/y')
})
