import { migrateFile } from '../core/migrate'
import { ConflictError, type FileStore, type StoredFile } from './types'

const PREFIX = 'piman:file:'
const FORMAT_KEY = 'piman:format'
const FORMAT = '2'

/**
 * localStorageをファイル置き場に見立てた実装。
 * ページを閉じる直前の保存が間に合うように、awaitを挟まず同期的に書き込む。
 */
export class LocalStore implements FileStore {
  private get(path: string): StoredFile | null {
    const raw = localStorage.getItem(PREFIX + path)
    if (raw === null) return null
    const { rev, content } = JSON.parse(raw) as { rev: string; content: string }
    return { path, rev, content }
  }

  /** 公開直後の版で書かれたデータを、いまの形式に1度だけ書き直す */
  private migrate() {
    if (localStorage.getItem(FORMAT_KEY) === FORMAT) return
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PREFIX)) continue
      const path = key.slice(PREFIX.length)
      const { rev, content } = this.get(path)!
      const next = migrateFile(path, content)
      if (next !== content)
        localStorage.setItem(key, JSON.stringify({ rev: `${rev}-v${FORMAT}`, content: next }))
    }
    localStorage.setItem(FORMAT_KEY, FORMAT)
  }

  async readAll() {
    this.migrate()
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .map((k) => this.get(k.slice(PREFIX.length))!)
  }

  async read(path: string) {
    return this.get(path)
  }

  async write(path: string, content: string, baseRev: string | null) {
    if ((this.get(path)?.rev ?? null) !== baseRev) throw new ConflictError(path)
    const rev = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    localStorage.setItem(PREFIX + path, JSON.stringify({ rev, content }))
    return rev
  }

  async rename(from: string, to: string) {
    if (this.get(to)) throw new ConflictError(to)
    const raw = localStorage.getItem(PREFIX + from)
    if (raw === null) throw new Error(`${from} がありません`)
    localStorage.setItem(PREFIX + to, raw)
    localStorage.removeItem(PREFIX + from)
  }

  async remove(path: string) {
    localStorage.removeItem(PREFIX + path)
  }

  watch(onChange: (path: string) => void) {
    // storageイベントは、ほかのタブが書いたときだけ届く
    const listener = (e: StorageEvent) => {
      if (e.key?.startsWith(PREFIX)) onChange(e.key.slice(PREFIX.length))
    }
    window.addEventListener('storage', listener)
    return () => window.removeEventListener('storage', listener)
  }
}
