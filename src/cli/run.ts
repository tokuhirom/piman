import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { checkFiles } from '../core/check'
import { freePath, newTask } from '../core/create'
import { formatDate, today, weekday } from '../core/dates'
import { parseDoc, serializeDoc } from '../core/doc'
import { parseSchedule, type ScheduleEvent } from '../core/schedule'
import { dailyTasks, STATUS_LABEL, toTask, type Status, type Task } from '../core/tasks'
import { createFile, dataDir, readAll } from './files'

const HELP = `使い方: piman <コマンド>

  piman add <タスク名>    タスクを作り、ファイルのパスを出す
  piman today [--json]    今日の予定と、今日見るべきタスクを出す
  piman check             ファイルの形式の間違いを探す。あれば終了コードは1

  -h, --help      この説明を出す
  -V, --version   版を出す

保存フォルダは、環境変数 PIMAN_DATA_DIR、アプリで選んだフォルダ、~/piman の順に決まります。
`

export interface Io {
  env: Record<string, string | undefined>
  out: (text: string) => void
  err: (text: string) => void
}

/** 使い方の間違い。終了コードを2にして、checkが見つけた間違いと区別する */
class UsageError extends Error {}

/** 終了コードを返す */
export function run(argv: string[], version: string, io: Io): number {
  try {
    return dispatch(argv, version, io)
  } catch (e) {
    io.err(`piman: ${(e as Error).message}\n`)
    if (e instanceof UsageError) io.err('使い方は piman --help で確かめられます。\n')
    return 2
  }
}

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'V' },
      },
    })
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
}

function dispatch(argv: string[], version: string, io: Io): number {
  const { values, positionals } = parse(argv)
  const [command, ...rest] = positionals
  if (values.version) {
    io.out(`${version}\n`)
    return 0
  }
  if (values.help) {
    io.out(HELP)
    return 0
  }
  if (!command) {
    io.err(HELP)
    return 2
  }
  if (!['add', 'today', 'check'].includes(command)) throw new UsageError(`${command} というコマンドはありません`)
  if (values.json && command !== 'today') throw new UsageError('--json は today でだけ使えます')
  if (command !== 'add' && rest.length) throw new UsageError(`余分な引数があります: ${rest.join(' ')}`)
  if (command === 'add') return add(rest.join(' ').trim(), io)
  return command === 'today' ? showToday(!!values.json, io) : check(io)
}

function add(title: string, io: Io): number {
  if (!title) throw new UsageError('タスク名を書いてください')
  const dir = dataDir(io.env)
  const { files, skipped } = readAll(dir)
  const paths = [...files.map((f) => f.path), ...skipped]
  for (;;) {
    const path = freePath('tasks', title, paths)
    if (createFile(dir, path, serializeDoc(newTask(path, title)))) {
      io.out(`${join(dir, path)}\n`)
      return 0
    }
    // 調べたあとに、ほかのプロセスが同じ名前で作った
    paths.push(path)
  }
}

function showToday(json: boolean, io: Io): number {
  const dir = dataDir(io.env)
  const { files, skipped } = readAll(dir)
  const date = today()
  const all = files.filter((f) => f.path.startsWith('tasks/')).map((f) => toTask(parseDoc(f.path, f.content)))
  const tasks = dailyTasks(all, date, date)
  const file = files.find((f) => f.path === `schedule/${date}.json`)
  const { events, error } = file ? parseSchedule(file.content) : { events: [], error: false }

  const warnings = skipped.map((p) => `${p} を読めません（UTF-8で保存し直してください）`)
  if (error) warnings.push(`読み取れない予定があります（schedule/${date}.json）`)
  if (json) io.out(JSON.stringify({ date, dir, events, ...tasks, warnings }, null, 2) + '\n')
  else {
    const section = (title: string, lines: string[]) =>
      `\n${title}\n${lines.length ? lines.map((l) => `  ${l}`).join('\n') : '  なし'}\n`
    io.out(
      `${date}（${weekday(date)}）\n` +
        section('予定', events.map(eventLine)) +
        section('締め切り・見直し', tasks.attention.map(taskLine)) +
        section('実行中', tasks.doing.map(taskLine)) +
        section('未仕分け', tasks.unsorted.map(taskLine)),
    )
  }
  for (const w of warnings) io.err(`piman: ${w}\n`)
  return 0
}

const eventLine = (e: ScheduleEvent) =>
  `${e.start ? e.start + (e.end && `-${e.end}`) : '終日'} ${e.title}`

function taskLine(t: Task): string {
  const notes = [
    STATUS_LABEL[t.status as Status] ?? t.status,
    t.due && `締め切り ${formatDate(t.due)}`,
    t.review && `見直し ${formatDate(t.review)}`,
    t.waitingFor && `待ち: ${t.waitingFor}`,
  ]
  return `${t.title} [${notes.filter(Boolean).join('、')}]`
}

function check(io: Io): number {
  const { files, skipped, ignored } = readAll(dataDir(io.env))
  const problems = [
    ...skipped.map((path) => ({ path, message: '読めません。UTF-8で保存し直してください' })),
    ...ignored.map((path) => ({ path, message: '場所か拡張子が違うため、pimanはこのファイルを読みません' })),
    ...checkFiles(files),
  ]
  for (const { path, message } of problems) io.out(`${path}: ${message}\n`)
  io.err(
    problems.length
      ? `${problems.length}件の間違いが見つかりました。\n`
      : `間違いは見つかりませんでした（${files.length}ファイル）。\n`,
  )
  return problems.length ? 1 : 0
}
