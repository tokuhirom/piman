import { timestamp, today } from '../core/dates'
import {
  folderOf,
  getMeta,
  isHtml,
  parseDoc,
  serializeDoc,
  setMeta,
  titleOf,
  toFileName,
  type Doc,
} from '../core/doc'
import { createNode, iterate, reconcile, update, type OutlineNode } from '../core/outline'
import { parseSchedule, type ScheduleEvent } from '../core/schedule'
import { toTask, type Status, type Task } from '../core/tasks'
import { ConflictError, type FileStore } from '../storage/types'

export interface Focus {
  path: string
  id: string
  /** -1は末尾 */
  offset: number
  /** 同じ場所への再フォーカスを区別する */
  nonce: number
}

export interface Selection {
  path: string
  anchor: string
  head: string
}

interface Snapshot {
  doc: Doc
  focus: Focus | null
}

interface History {
  undo: Snapshot[]
  redo: Snapshot[]
  /** 直前の編集と同じなら、1回のundoにまとめる */
  group: string | null
  at: number
}

interface Saved {
  rev: string
  content: string
}

export interface Notice {
  id: number
  text: string
  action?: { label: string; run: () => void }
}

const SAVE_DELAY = 400
const GROUP_WINDOW = 1000
const HISTORY_LIMIT = 200
const COLLAPSED_KEY = 'piman:ui:collapsed'

const isMarkdown = (path: string) => path.endsWith('.md')
const dirOf = (path: string) => path.split('/')[0]

/** 画面から見たデータの入り口。編集、履歴、保存、外部変更の取り込みを受け持つ */
export class Workspace {
  private docs = new Map<string, Doc>()
  private schedules = new Map<string, string>()
  /** notes/ のHTML。読むだけで、編集はしない */
  private pages = new Map<string, string>()
  private saved = new Map<string, Saved>()
  private histories = new Map<string, History>()
  private dirty = new Set<string>()
  private saving = new Set<string>()
  /** 保存の前後で通知が来て、まだ読み直していないパス */
  private stale = new Set<string>()
  private timer: number | undefined
  private listeners = new Set<() => void>()
  private collapsed: Record<string, string[]>
  private nonce = 0
  private noticeSeq = 0

  focus: Focus | null = null
  selection: Selection | null = null
  notices: Notice[] = []
  saveError = false
  /** 文書の増減のたびに変わる。リンク切れの表示の更新に使う */
  linkVersion = 0
  private known = ''

  constructor(readonly store: FileStore) {
    this.collapsed = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '{}')
    store.watch((path) => void this.pull(path))
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private emit() {
    const known = this.paths().join('\n')
    if (known !== this.known) {
      this.known = known
      this.linkVersion++
    }
    for (const fn of this.listeners) fn()
  }

  async load() {
    for (const f of await this.store.readAll()) this.accept(f.path, f.content, f.rev)
    this.emit()
  }

  private accept(path: string, content: string, rev: string) {
    this.saved.set(path, { rev, content })
    if (isHtml(path)) {
      if (dirOf(path) === 'notes') this.pages.set(path, content)
      return
    }
    if (!isMarkdown(path)) {
      this.schedules.set(path, content)
      return
    }
    const next = parseDoc(path, content)
    const prev = this.docs.get(path)
    next.root = prev ? reconcile(prev.root, next.root) : this.restoreCollapsed(path, next.root)
    this.docs.set(path, next)
    // 古い内容へ戻して外部の変更を消さないように、履歴は捨てる
    this.histories.delete(path)
  }

  /** 保存先で起きた変更を取り込む。未保存の編集があれば、保存時に競合として扱う */
  private async pull(path: string) {
    const busy = () => this.dirty.has(path) || this.saving.has(path)
    if (busy()) return void this.stale.add(path)
    const f = await this.store.read(path)
    if (busy()) return void this.stale.add(path)
    // 自分の保存も通知されてくる。取り込み直すと履歴が消えるので、同じ版なら何もしない
    if (f?.rev === this.saved.get(path)?.rev) return
    if (f) this.accept(path, f.content, f.rev)
    else this.forget(path)
    this.emit()
  }

  private forget(path: string) {
    for (const m of [this.docs, this.schedules, this.pages, this.saved, this.histories]) m.delete(path)
    this.dirty.delete(path)
  }

  // ---- 読み取り ----

  exists = (path: string) => this.saved.has(path) || this.dirty.has(path)

  /** まだファイルがないデイリーページなどは、空の文書として返す。書くまで保存されない */
  doc(path: string): Doc {
    let d = this.docs.get(path)
    if (!d) this.docs.set(path, (d = parseDoc(path, '')))
    return d
  }

  /** 存在するMarkdown文書 */
  list(dir?: string): Doc[] {
    return [...this.docs.values()].filter(
      (d) => this.exists(d.path) && (!dir || dirOf(d.path) === dir),
    )
  }

  /** HTMLのメモ */
  htmlNotes = () => [...this.pages].map(([path, content]) => ({ path, content }))
  html = (path: string) => this.pages.get(path) ?? null

  private paths = () => [...this.list().map((d) => d.path), ...this.pages.keys()]

  tasks = (): Task[] => this.list('tasks').map(toTask)

  schedule(date: string): { events: ScheduleEvent[]; error: boolean } {
    const src = this.schedules.get(`schedule/${date}.json`)
    return src === undefined ? { events: [], error: false } : parseSchedule(src)
  }

  /**
   * リンク先を探す。fromはリンクを書いたファイル。
   * 同じフォルダからの相対、data/ からのパスの順に当て、
   * 名前だけならtasks、notes（サブディレクトリを含む）、dailyの順に探す。
   */
  resolve(target: string, from: string): { path: string; anchor: string | null } | null {
    const [file, anchor = null] = target.split(/#\^?/) as [string, string?]
    if (!file) return null
    const parts = folderOf(from).split('/')
    for (const part of file.split('/')) {
      if (part === '..') parts.pop()
      else if (part !== '.') parts.push(part)
    }
    const hit = (base: string) =>
      [base, `${base}.md`, `${base}.html`].find((p) => /\.(md|html?)$/i.test(p) && this.exists(p))
    const names = file.includes('/')
      ? []
      : ['tasks', 'notes', 'daily'].flatMap((dir) => [
          hit(`${dir}/${file}`),
          ...this.paths()
            .filter((p) => dirOf(p) === dir && (titleOf(p) === file || p.endsWith(`/${file}`)))
            .sort(),
        ])
    const path = [hit(parts.join('/')), hit(file), ...names].find((p) => p !== undefined)
    return path ? { path, anchor } : null
  }

  // ---- 編集 ----

  private history(path: string): History {
    let h = this.histories.get(path)
    if (!h) this.histories.set(path, (h = { undo: [], redo: [], group: null, at: 0 }))
    return h
  }

  /** groupが同じ編集が短い間隔で続くと、1回のundoで戻る */
  edit(path: string, change: Partial<Pick<Doc, 'root' | 'meta'>>, group: string | null = null) {
    const before = this.doc(path)
    const next = { ...before, ...change }
    if (next.root === before.root && next.meta === before.meta) return
    const h = this.history(path)
    const now = Date.now()
    if (!group || group !== h.group || now - h.at > GROUP_WINDOW) {
      h.undo.push({ doc: before, focus: this.focus })
      if (h.undo.length > HISTORY_LIMIT) h.undo.shift()
    }
    h.redo = []
    h.group = group
    h.at = now
    this.put(next)
  }

  private put(doc: Doc) {
    this.docs.set(doc.path, doc)
    this.dirty.add(doc.path)
    this.rememberCollapsed(doc)
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.flush(), SAVE_DELAY)
    this.emit()
  }

  undo = (path: string) => this.step(path, 'undo', 'redo')
  redo = (path: string) => this.step(path, 'redo', 'undo')

  private step(path: string, from: 'undo' | 'redo', to: 'undo' | 'redo') {
    const h = this.history(path)
    const snap = h[from].pop()
    if (!snap) return
    h[to].push({ doc: this.doc(path), focus: this.focus })
    h.group = null
    this.selection = null
    this.focus = snap.focus && { ...snap.focus, nonce: ++this.nonce }
    this.put(snap.doc)
  }

  setFocus(path: string, id: string, offset = -1) {
    this.selection = null
    this.focus = { path, id, offset, nonce: ++this.nonce }
    this.emit()
  }

  blur(id?: string) {
    if (!this.focus || (id && this.focus.id !== id)) return
    this.focus = null
    this.emit()
  }

  select(selection: Selection | null) {
    this.selection = selection
    if (selection) this.focus = null
    this.emit()
  }

  // ---- 折りたたみ ----
  // エージェントが読むファイルを汚さないように、折りたたみは画面側の状態として別に持つ。

  toggleCollapsed(path: string, id: string, value?: boolean) {
    const doc = this.doc(path)
    const root = update(doc.root, id, (n) => ({ ...n, collapsed: value ?? !n.collapsed }))
    const next = { ...doc, root }
    this.docs.set(path, next)
    this.rememberCollapsed(next)
    this.emit()
  }

  private walkKeys(root: OutlineNode, fn: (n: OutlineNode, key: string) => OutlineNode) {
    const walk = (n: OutlineNode, prefix: string): OutlineNode => ({
      ...n,
      children: n.children.map((c) => {
        const key = `${prefix}/${c.anchor ?? c.text.slice(0, 60)}`
        return walk(fn(c, key), key)
      }),
    })
    return walk(root, '')
  }

  private rememberCollapsed(doc: Doc) {
    const keys: string[] = []
    if ([...iterate(doc.root)].some((n) => n.collapsed)) {
      this.walkKeys(doc.root, (n, key) => {
        if (n.collapsed && n.children.length) keys.push(key)
        return n
      })
    }
    if (!keys.length && !this.collapsed[doc.path]) return
    if (keys.length) this.collapsed[doc.path] = keys
    else delete this.collapsed[doc.path]
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(this.collapsed))
    } catch {
      // 見た目の状態なので、保存できなくても編集は続けられる
    }
  }

  private restoreCollapsed(path: string, root: OutlineNode): OutlineNode {
    const keys = new Set(this.collapsed[path] ?? [])
    if (!keys.size) return root
    return this.walkKeys(root, (n, key) => ({ ...n, collapsed: keys.has(key) }))
  }

  // ---- 保存 ----

  async flush() {
    clearTimeout(this.timer)
    await Promise.all([...this.dirty].map((p) => this.save(p)))
  }

  /** 書きかけがなくなるまで待つ。保存に失敗したら、待たずに戻る */
  async settle() {
    do {
      await this.flush()
      if (this.saving.size) await new Promise((r) => setTimeout(r, 20))
    } while ((this.dirty.size || this.saving.size) && !this.saveError)
  }

  private async save(path: string): Promise<void> {
    if (this.saving.has(path)) return
    await this.saveOnce(path)
    if (!this.dirty.has(path) && this.stale.delete(path)) void this.pull(path)
  }

  private async saveOnce(path: string): Promise<void> {
    let doc = this.doc(path)
    const base = this.saved.get(path)
    let content = serializeDoc(doc)
    if (content === (base?.content ?? '')) {
      this.dirty.delete(path)
      return
    }
    if (dirOf(path) === 'tasks' || dirOf(path) === 'notes') {
      doc = { ...doc, meta: setMeta(doc.meta, 'modified', timestamp()) }
      this.docs.set(path, doc)
      content = serializeDoc(doc)
    }
    this.saving.add(path)
    this.dirty.delete(path)
    try {
      const rev = await this.store.write(path, content, base?.rev ?? null)
      this.saved.set(path, { rev, content })
      this.saveError = false
    } catch (e) {
      if (e instanceof ConflictError) await this.resolveConflict(path, content)
      else {
        console.error(e)
        this.dirty.add(path)
        this.saveError = true
      }
    } finally {
      this.saving.delete(path)
    }
    this.emit()
    if (this.dirty.has(path) && !this.saveError) await this.saveOnce(path)
  }

  /** どちらの内容も失わないように、自分の編集は別のメモに残し、元のファイルは相手の内容にする */
  private async resolveConflict(path: string, mine: string) {
    const theirs = await this.store.read(path)
    if (theirs?.content === mine) {
      this.saved.set(path, { rev: theirs.rev, content: mine })
      return
    }
    if (!theirs) {
      // 相手が消したファイルは、編集した側を優先して作り直す
      this.saved.delete(path)
      this.dirty.add(path)
      return
    }
    // 保存を待つ間に続けて入力した分も含める
    const latest = serializeDoc(this.doc(path))
    const copy = this.freePath('notes', `競合 ${titleOf(path)}`)
    const rev = await this.store.write(copy, latest, null)
    this.accept(copy, latest, rev)
    this.dirty.delete(path)
    this.accept(path, theirs.content, theirs.rev)
    this.notify(
      `「${titleOf(path)}」はほかの場所でも変更されていました。こちらの編集は「${titleOf(copy)}」に残しました。`,
      { label: '開く', run: () => (location.hash = fileHash(copy)) },
    )
  }

  // ---- ファイル操作 ----

  private freePath(dir: string, title: string, except?: string): string {
    const taken = new Set(this.paths().map((p) => p.toLowerCase()))
    if (except) taken.delete(except.toLowerCase())
    const name = toFileName(title)
    let path = `${dir}/${name}.md`
    // 大文字と小文字を区別しないファイルシステムでも衝突しないようにする
    for (let i = 2; taken.has(path.toLowerCase()); i++) path = `${dir}/${name} (${i}).md`
    return path
  }

  createTask(title: string, init: { status?: Status; children?: OutlineNode[] } = {}): string {
    const now = timestamp()
    const id = `${today().replace(/-/g, '')}-${Math.random().toString(36).slice(2, 8)}`
    return this.create('tasks', title, init.children, [
      ['task_id', id],
      ['status', init.status ?? 'icebox'],
      ['created', now],
      ['modified', now],
    ])
  }

  createNote(title: string): string {
    const now = timestamp()
    return this.create('notes', title, [], [['created', now], ['modified', now]])
  }

  private create(dir: string, title: string, children: OutlineNode[] = [], meta: [string, string][]) {
    const path = this.freePath(dir, title)
    // ファイル名に入りきらない長さの題名は、本文に全文を残す
    const full = titleOf(path).includes('…') && !title.includes('…')
    const doc = parseDoc(path, '')
    doc.root.children = full ? [createNode(title), ...children] : children
    for (const [k, v] of meta) doc.meta = setMeta(doc.meta, k, v)
    this.put(doc)
    return path
  }

  setTaskMeta(path: string, values: Record<string, string | null>) {
    let { meta } = this.doc(path)
    for (const [k, v] of Object.entries(values)) {
      if (getMeta(meta, k) !== v) meta = setMeta(meta, k, v)
    }
    this.edit(path, { meta })
  }

  /** 名前を変え、ほかの文書からのリンクも書き換える */
  async rename(path: string, title: string): Promise<string> {
    if (!title.trim() || toFileName(title) === titleOf(path)) return path
    await this.flush()
    const to = this.freePath(folderOf(path), title, path)
    await this.store.rename(path, to)
    const links = this.list().map((d) => ({ path: d.path, root: this.relink(d, path, to) }))
    const saved = this.saved.get(path)
    if (saved) this.saved.set(to, saved)
    this.docs.set(to, { ...this.doc(path), path: to })
    // 待っている間に入力された分は、新しい名前で保存する
    if (this.dirty.has(path)) this.dirty.add(to)
    this.rememberCollapsed(this.doc(to))
    this.forget(path)
    for (const l of links) this.edit(l.path === path ? to : l.path, { root: l.root })
    this.emit()
    return to
  }

  private relink(doc: Doc, from: string, to: string): OutlineNode {
    // 同じ名前のファイルがほかにあるときは、取り違えないようにパスで書く
    const unique = !this.paths().some((p) => p !== from && titleOf(p) === titleOf(to))
    const walk = (n: OutlineNode): OutlineNode => {
      const text = n.text.replace(/\[\[([^[\]|#\n]+)([^[\]\n]*)\]\]/g, (raw, file: string, rest: string) => {
        if (this.resolve(file, doc.path)?.path !== from) return raw
        const name = file.includes('/') || !unique ? to.replace(/\.md$/, '') : titleOf(to)
        return `[[${name}${rest}]]`
      })
      const children = n.children.map(walk)
      const same = text === n.text && children.every((c, i) => c === n.children[i])
      return same ? n : { ...n, text, children }
    }
    return walk(doc.root)
  }

  async remove(path: string) {
    await this.flush()
    const page = this.html(path)
    const doc = page === null ? this.doc(path) : null
    await this.store.remove(path)
    this.forget(path)
    this.emit()
    this.notify(`「${titleOf(path)}」を削除しました。`, {
      label: '元に戻す',
      run: () => {
        if (doc) this.put({ ...doc, path: this.freePath(folderOf(path), titleOf(path)) })
        else void this.restorePage(path, page!)
      },
    })
  }

  private async restorePage(path: string, content: string) {
    try {
      this.accept(path, content, await this.store.write(path, content, null))
      this.emit()
    } catch (e) {
      console.error(e)
      this.notify(`「${titleOf(path)}」を元に戻せませんでした。`)
    }
  }

  /** すべてのファイルを消して入れ替える */
  async replaceAll(files: Record<string, string>) {
    clearTimeout(this.timer)
    for (const f of await this.store.readAll()) await this.store.remove(f.path)
    for (const p of [...this.docs.keys(), ...this.schedules.keys(), ...this.pages.keys()]) this.forget(p)
    this.collapsed = {}
    localStorage.removeItem(COLLAPSED_KEY)
    this.focus = this.selection = null
    for (const [path, content] of Object.entries(files)) {
      this.accept(path, content, await this.store.write(path, content, null))
    }
    this.emit()
  }

  // ---- 通知 ----

  notify(text: string, action?: Notice['action']) {
    const id = ++this.noticeSeq
    this.notices = [...this.notices, { id, text, action }]
    this.emit()
    window.setTimeout(() => this.dismiss(id), 10000)
  }

  dismiss(id: number) {
    this.notices = this.notices.filter((n) => n.id !== id)
    this.emit()
  }
}

export function fileHash(path: string, zoom?: string | null): string {
  const [dir, ...rest] = path.replace(/\.md$/, '').split('/')
  const hash = `#/${dir}/${rest.map(encodeURIComponent).join('/')}`
  return zoom ? `${hash}?z=${encodeURIComponent(zoom)}` : hash
}
