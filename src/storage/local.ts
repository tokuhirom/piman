import { ConflictError, type FileStore, type StoredFile } from './types'

const PREFIX = 'piman:file:'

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

  async readAll() {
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
