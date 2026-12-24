import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ConflictError, type FileStore, type Folder, type StoredFile } from './types'

/** src-tauri/src/store.rs の Error */
type StoreError = { kind: 'conflict' } | { kind: 'other'; message: string }

async function call<T>(command: string, path: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (e) {
    const error = e as StoreError
    throw error.kind === 'conflict' ? new ConflictError(path) : new Error(error.message ?? String(e))
  }
}

/** アプリ版の保存先。実ファイルの読み書きと監視はRust側で行う */
export class TauriStore implements FileStore {
  private known = new Set<string>()
  private listeners = new Set<(path: string) => void>()
  /** 直前のreadAllで読めなかったファイル */
  skipped: string[] = []

  private constructor(readonly folder: Folder) {}

  static async open() {
    const store = new TauriStore({
      path: await invoke<string>('data_folder'),
      open: () => invoke('open_data_folder'),
      choose: async (beforeRestart) => {
        if (!(await invoke<boolean>('choose_data_folder'))) return
        await beforeRestart()
        await invoke('restart')
      },
    })
    // 読み込みの途中の変更も逃さないように、読む前から待ち受ける
    await listen<string | null>('store-changed', (e) => void store.changed(e.payload))
    return store
  }

  private async changed(path: string | null) {
    let paths = [path && nfc(path)]
    if (path === null) {
      const before = [...this.known]
      await this.readAll()
      paths = [...new Set([...before, ...this.known])]
    }
    for (const p of paths) for (const fn of this.listeners) fn(p!)
  }

  async readAll() {
    const all = await call<{ files: StoredFile[]; skipped: string[] }>('read_all', '', {})
    const files = all.files.map((f) => ({ ...f, path: nfc(f.path) }))
    this.skipped = all.skipped
    this.known = new Set(files.map((f) => f.path))
    return files
  }

  async read(path: string) {
    const f = await call<StoredFile | null>('read_file', path, { path })
    // Macでは、大文字と小文字だけを変えたあとも、古い名前で読めてしまう
    const other = [...this.known].some((p) => p !== path && p.toLowerCase() === path.toLowerCase())
    if (f && !other) {
      this.known.add(path)
      return f
    }
    this.known.delete(path)
    return null
  }

  async write(path: string, content: string, baseRev: string | null) {
    const rev = await call<string>('write_file', path, { path, content, baseRev })
    this.known.add(path)
    return rev
  }

  async rename(from: string, to: string) {
    await call('rename_file', to, { from, to })
    this.known.delete(from)
    this.known.add(to)
  }

  async remove(path: string) {
    await call('remove_file', path, { path })
    this.known.delete(path)
  }

  watch(onChange: (path: string) => void) {
    this.listeners.add(onChange)
    return () => void this.listeners.delete(onChange)
  }
}

/**
 * Macのファイル名は、濁点を分けた形（NFD）のこともある。リンクの文字列と比べられるようにそろえる。
 * Macのファイルシステムは両者を同じ名前とみなすので、そろえた名前のまま読み書きできる。
 */
const nfc = (path: string) => path.normalize('NFC')
