import { randomUUID } from 'node:crypto'
import {
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 扱うフォルダと、その中に置くファイルの拡張子。src-tauri/src/store.rs のDIRSとそろえる */
const DIRS: Record<string, string[]> = {
  tasks: ['.md'],
  notes: ['.md', '.html', '.htm'],
  daily: ['.md'],
  schedule: ['.json'],
}

type Env = Record<string, string | undefined>

/** アプリ版と同じく、環境変数、アプリの設定、既定の ~/piman の順に決める */
export function dataDir(env: Env, platform = process.platform): string {
  if (env.PIMAN_DATA_DIR) return env.PIMAN_DATA_DIR
  const home = env.HOME || homedir()
  const config =
    platform === 'darwin'
      ? join(home, 'Library/Application Support')
      : env.XDG_CONFIG_HOME || join(home, '.config')
  const settings = join(config, 'io.github.tokuhirom.piman/settings.json')
  if (existsSync(settings)) {
    let dir: string | null | undefined
    try {
      dir = (JSON.parse(readFileSync(settings, 'utf8')) as { data_dir?: string | null }).data_dir
    } catch (e) {
      throw new Error(`アプリの設定を読めません（${settings}）: ${(e as Error).message}`)
    }
    if (dir) return dir
  }
  const dir = join(home, 'piman')
  mkdirSync(dir, { recursive: true })
  return dir
}

export interface Listing {
  files: { path: string; content: string }[]
  /** UTF-8でないなどの理由で読めなかったファイル */
  skipped: string[]
  /** 場所か拡張子が違うため、アプリが読まないファイル。notes/ には画像なども置けるので含めない */
  ignored: string[]
}

export function readAll(dir: string): Listing {
  // 外付けディスクが外れているときなどに、空とみなさない
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`保存フォルダがありません: ${dir}`)
  const out: Listing = { files: [], skipped: [], ignored: [] }
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const walk = (top: string, sub: string) => {
    for (const entry of readdirSync(join(dir, sub), { withFileTypes: true })) {
      // エディタや同期ツールの一時ファイル
      if (entry.name.startsWith('.')) continue
      const raw = `${sub}/${entry.name}`
      if (entry.isDirectory()) {
        walk(top, raw)
        continue
      }
      // Macのファイル名は、濁点を分けた形（NFD）のこともある
      const path = raw.normalize('NFC')
      const known = DIRS[top].some((ext) => entry.name.endsWith(ext))
      if (!known || (top !== 'notes' && sub !== top)) {
        if (top !== 'notes') out.ignored.push(path)
        continue
      }
      try {
        out.files.push({ path, content: utf8.decode(readFileSync(join(dir, raw))) })
      } catch {
        out.skipped.push(path)
      }
    }
  }
  for (const top of Object.keys(DIRS)) if (existsSync(join(dir, top))) walk(top, top)
  return out
}

/**
 * 新しいファイルを作る。同じ名前があれば、何も書かずにfalseを返す。
 * 書きかけのファイルを見せないように、一時ファイルに書いてから名前を付ける。
 */
export function createFile(dir: string, path: string, content: string): boolean {
  const target = join(dir, path)
  const parent = join(target, '..')
  mkdirSync(parent, { recursive: true })
  const tmp = join(parent, `.piman-${randomUUID()}`)
  try {
    writeFileSync(tmp, content, { flag: 'wx' })
    try {
      linkSync(tmp, target)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
      // ハードリンクを作れないファイルシステム（exFATなど）
      copyFileSync(tmp, target, constants.COPYFILE_EXCL)
    }
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  } finally {
    rmSync(tmp, { force: true })
  }
}
