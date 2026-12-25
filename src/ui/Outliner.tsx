import { Component, createRef } from 'preact'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { expandRelativeDates } from '../core/dates'
import { titleOf } from '../core/doc'
import { filterOutline, parseQuery } from '../core/filter'
import { parsePasted, serializeNodes } from '../core/markdown'
import * as O from '../core/outline'
import type { OutlineNode } from '../core/outline'
import { fileHash, type Workspace } from '../state/workspace'
import { caretEdges, offsetFromPoint } from './caret'
import { isImeKey, modKey, useWorkspace } from './context'
import { EditBar } from './EditBar'
import { Inline } from './Inline'
import { NodeMenu } from './NodeMenu'

interface Props {
  path: string
  /** 表示の根。省略すると文書全体 */
  baseId?: string
  /** 根そのものも1行目に出して編集できるようにする（ズーム中） */
  showBase?: boolean
  hidden?: O.IsHidden
  query?: string
  onFilter: (query: string) => void
  onZoom?: (id: string | null) => void
  placeholder?: string
}

interface Drop {
  id: string
  position: O.DropPosition
}

/** 1つのアウトラインに対する操作。行の再描画を抑えるため、同じインスタンスを使い続ける */
class Controller {
  props!: Props
  shown: Set<string> | null = null
  setDrop!: (d: Drop | null) => void
  setMenu!: (m: { id: string; x: number; y: number } | null) => void
  el = createRef<HTMLDivElement>()

  constructor(readonly ws: Workspace) {}

  get path() {
    return this.props.path
  }
  get root() {
    return this.ws.doc(this.path).root
  }
  get base() {
    return (this.props.baseId && O.find(this.root, this.props.baseId)) || this.root
  }
  get rows(): OutlineNode[] {
    const rows = O.visible(this.base, { hidden: this.props.hidden, only: this.shown })
    return this.props.showBase ? [this.base, ...rows] : rows
  }
  isBase = (id: string) => id === this.base.id

  commit(root: OutlineNode, focus?: { id: string; offset: number }, group?: string) {
    this.ws.edit(this.path, { root }, group)
    if (focus) this.ws.setFocus(this.path, focus.id, focus.offset)
  }

  selectedIds(): string[] {
    const s = this.ws.selection
    return s && s.path === this.path ? O.siblingRange(this.root, s.anchor, s.head) : []
  }

  /** 選択した範囲、または1つのノードに対する操作。カーソル位置は保つ */
  apply(id: string, op: (root: OutlineNode, ids: string[]) => OutlineNode) {
    const selected = this.selectedIds()
    const ids = selected.length ? selected : [id]
    if (ids.some(this.isBase)) return
    const { focus, selection } = this.ws
    const el = document.activeElement
    const offset = el instanceof HTMLTextAreaElement ? el.selectionStart : -1
    this.ws.edit(this.path, { root: op(this.root, ids) })
    if (selection) this.ws.select(selection)
    else if (focus) this.ws.setFocus(this.path, focus.id, offset)
  }

  /** 操作バーのボタン。canは、押して何かが変わるかどうか */
  barActions(id: string) {
    const { hidden } = this.props
    const ids = [id]
    const can = (next: OutlineNode) => !this.isBase(id) && next !== this.root
    return [
      { name: '字上げ', icon: 'M20 5H10M20 12H10M20 19H4M7 8 3 12l4 4', can: can(O.outdent(this.root, ids, this.base.id)), run: () => this.outdent(id) },
      { name: '字下げ', icon: 'M20 5H12M20 12H12M20 19H4M4 8l4 4-4 4', can: can(O.indent(this.root, ids, hidden)), run: () => this.indent(id) },
      { name: '上へ移動', icon: 'M12 20V4M5 11l7-7 7 7', can: can(O.move(this.root, ids, -1, hidden)), run: () => this.move(id, -1) },
      { name: '下へ移動', icon: 'M12 4v16M5 13l7 7 7-7', can: can(O.move(this.root, ids, 1, hidden)), run: () => this.move(id, 1) },
    ]
  }

  indent = (id: string) => this.apply(id, (r, ids) => O.indent(r, ids, this.props.hidden))
  outdent = (id: string) => this.apply(id, (r, ids) => O.outdent(r, ids, this.base.id))
  move = (id: string, dir: -1 | 1) =>
    this.apply(id, (r, ids) => O.move(r, ids, dir, this.props.hidden))

  /** なし → 未完了 → 完了 → なし */
  cycleCheck = (id: string) => {
    const now = O.find(this.root, this.selectedIds()[0] ?? id)?.checked ?? null
    const checked = now === null ? false : now ? null : true
    this.apply(id, (r, ids) => ids.reduce((acc, i) => O.patch(acc, i, { checked }), r))
  }

  toggleDone(node: OutlineNode) {
    this.ws.edit(this.path, { root: O.patch(this.root, node.id, { checked: !node.checked }) })
  }

  setText(node: OutlineNode, text: string) {
    // 「[ ] 」と打つとチェックボックスになる
    const m = node.checked === null ? /^\[([ xX]?)\] /.exec(text) : null
    if (m) {
      const checked = m[1].toLowerCase() === 'x'
      this.commit(O.patch(this.root, node.id, { text: text.slice(m[0].length), checked }), {
        id: node.id,
        offset: 0,
      })
      return
    }
    this.ws.edit(this.path, { root: O.patch(this.root, node.id, { text }) }, `text:${node.id}`)
  }

  /** 編集を終えたノードで「@明日」などを日付に直す */
  finish(id: string) {
    const node = O.find(this.root, id)
    if (!node) return
    const text = expandRelativeDates(node.text)
    if (text !== node.text)
      this.ws.edit(this.path, { root: O.patch(this.root, id, { text }) }, `text:${id}`)
  }

  removeNodes(ids: string[]) {
    if (!ids.length || ids.some(this.isBase)) return
    const { rows } = this
    const first = rows.findIndex((r) => r.id === ids[0])
    const next = O.remove(this.root, ids)
    this.ws.edit(this.path, { root: next })
    const target =
      rows[first - 1] ?? rows.slice(first).find((r) => O.find(next, r.id) !== null) ?? null
    if (target) this.ws.setFocus(this.path, target.id)
    else {
      this.ws.selection = null
      this.ws.blur()
    }
  }

  addFirst = () => {
    const node = O.createNode()
    this.commit(O.insert(this.root, this.base.id, 0, [node]), { id: node.id, offset: 0 })
  }

  addLast = () => {
    const last = this.base.children.filter((c) => !this.props.hidden?.(c)).at(-1)
    if (last && !last.text && !last.children.length) return this.ws.setFocus(this.path, last.id)
    const node = O.createNode()
    const root = last
      ? O.insertAfter(this.root, last.id, [node])
      : O.insert(this.root, this.base.id, 0, [node])
    this.commit(root, { id: node.id, offset: 0 })
  }

  paste(id: string, src: string) {
    const used = new Set([...O.iterate(this.root)].map((n) => n.anchor))
    // 複製でアンカーが重なるとリンク先が決まらないので、すでにあるものは外す
    const clean = (n: OutlineNode): OutlineNode => ({
      ...n,
      anchor: n.anchor?.startsWith('event-') || used.has(n.anchor) ? undefined : n.anchor,
      children: n.children.map(clean),
    })
    const nodes = parsePasted(src).map(clean)
    const node = O.find(this.root, id)
    if (!nodes.length || !node) return
    let root = this.root
    if (this.isBase(id) || (node.children.length && !node.collapsed))
      root = O.insert(root, id, 0, nodes)
    else root = O.insertAfter(root, id, nodes)
    if (!node.text && !node.children.length && !this.isBase(id) && !node.anchor)
      root = O.remove(root, [id])
    this.commit(root, { id: nodes.at(-1)!.id, offset: -1 })
  }

  markdownOf(ids: string[]) {
    return serializeNodes(ids.map((id) => O.find(this.root, id)).filter((n) => n !== null)) + '\n'
  }

  /** ノードへのリンク。必要になったこのときに、初めてアンカーを付ける */
  linkTo(id: string): string {
    let anchor = O.find(this.root, id)?.anchor
    if (!anchor) {
      anchor = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
      this.ws.edit(this.path, { root: O.patch(this.root, id, { anchor }) })
    }
    return `[[${this.path.replace(/\.md$/, '')}#^${anchor}]]`
  }

  toTask(id: string) {
    const node = O.find(this.root, id)
    if (!node?.text.trim()) return
    const [title] = node.text.split('\n')
    const rest = node.text.slice(title.length + 1)
    const children = rest ? [O.createNode(rest), ...node.children] : node.children
    const path = this.ws.createTask(title, { children })
    this.commit(
      O.patch(this.root, id, { text: `[[${titleOf(path)}]]`, checked: null, children: [] }),
    )
    this.ws.notify(`「${titleOf(path)}」をタスクにしました。`, {
      label: '開く',
      run: () => (location.hash = fileHash(path)),
    })
  }

  focusNeighbor(id: string, dir: -1 | 1, offset: number): boolean {
    const { rows } = this
    const next = rows[rows.findIndex((r) => r.id === id) + dir]
    if (!next) return false
    this.ws.setFocus(this.path, next.id, offset)
    return true
  }

  startSelection(id: string) {
    if (this.isBase(id)) return
    this.ws.select({ path: this.path, anchor: id, head: id })
    this.el.current?.focus({ preventScroll: true })
  }

  // ---- キー操作 ----

  /** 編集中でも選択中でも同じ動きをするもの。処理したらtrue */
  private commonKey(e: KeyboardEvent, id: string): boolean {
    const mod = modKey(e)
    if (e.key === 'Tab') e.shiftKey ? this.outdent(id) : this.indent(id)
    else if (e.key === 'Enter' && mod) this.cycleCheck(id)
    else if (e.altKey && !mod && e.key === 'ArrowUp') this.move(id, -1)
    else if (e.altKey && !mod && e.key === 'ArrowDown') this.move(id, 1)
    else if (mod && e.key === '.') this.ws.toggleCollapsed(this.path, id)
    else if (mod && e.key === ']') this.props.onZoom?.(id)
    else if (mod && e.key === '[') this.zoomOut()
    else if (mod && !e.altKey && e.key.toLowerCase() === 'z')
      e.shiftKey ? this.ws.redo(this.path) : this.ws.undo(this.path)
    else if (mod && !e.shiftKey && e.key.toLowerCase() === 'y') this.ws.redo(this.path)
    else if (mod && e.shiftKey && e.key === 'Backspace') {
      const selected = this.selectedIds()
      this.removeNodes(selected.length ? selected : [id])
    } else return false
    return true
  }

  private zoomOut() {
    if (!this.props.showBase) return
    const parent = O.parentOf(this.root, this.base.id)
    this.props.onZoom?.(parent && parent.id !== this.root.id ? parent.id : null)
  }

  editKey(e: KeyboardEvent, node: OutlineNode, mirror: HTMLElement) {
    if (isImeKey(e)) return
    const ta = e.currentTarget as HTMLTextAreaElement
    const { selectionStart: start, selectionEnd: end } = ta
    const { id } = node
    const done = this.commonKey(e, id) || this.textKey(e, node, ta, start, end, mirror)
    if (done) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  /**
   * スマホのキーボードでは、keydownからどのキーか分からないことがある（keyCodeが229になる）。
   * そのときは、続いて届くbeforeinputの種類で見分ける。変換の確定では、これらの種類は届かない。
   */
  softInput(e: InputEvent, node: OutlineNode, mirror: HTMLElement) {
    const ta = e.currentTarget as HTMLTextAreaElement
    const { selectionStart: start, selectionEnd: end } = ta
    const { inputType } = e
    const enter =
      inputType === 'insertLineBreak' ||
      inputType === 'insertParagraph' ||
      (inputType === 'insertText' && e.data === '\n')
    const key = enter ? 'Enter' : inputType === 'deleteContentBackward' ? 'Backspace' : null
    if (!key || !e.cancelable) return
    const plain = { key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false }
    if (this.textKey(plain, node, ta, start, end, mirror)) e.preventDefault()
  }

  private textKey(
    e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>,
    node: OutlineNode,
    ta: HTMLTextAreaElement,
    start: number,
    end: number,
    mirror: HTMLElement,
  ): boolean {
    const { id } = node
    const base = this.isBase(id)
    if (e.metaKey || e.ctrlKey || e.altKey) return false
    switch (e.key) {
      case 'Enter': {
        if (e.shiftKey) return false
        const at = O.locate(this.root, id)!
        const parent = at.ancestors.at(-1)
        const last = parent && at.index === parent.children.length - 1
        if (!base && !node.text && !node.children.length && last && !this.isBase(parent.id)) {
          this.outdent(id)
          return true
        }
        const text = ta.value
        const root = O.patch(this.root, id, { text: text.slice(0, start) + text.slice(end) })
        const r = O.split(root, id, start, base)
        this.commit(r.root, { id: r.focusId, offset: r.offset })
        return true
      }
      case 'Backspace': {
        if (start !== 0 || end !== 0) return false
        if (node.checked !== null) {
          this.commit(O.patch(this.root, id, { checked: null }), { id, offset: 0 })
          return true
        }
        if (base || this.shown) return true
        const { rows } = this
        const prev = rows[rows.findIndex((r) => r.id === id) - 1]
        const r = prev && O.mergeInto(this.root, prev.id, id)
        if (r) this.commit(r.root, { id: r.focusId, offset: r.offset })
        else if (!node.text && !node.children.length && !node.anchor) this.removeNodes([id])
        return true
      }
      case 'Delete': {
        if (start !== ta.value.length || end !== start || this.shown) return false
        const { rows } = this
        const next = rows[rows.findIndex((r) => r.id === id) + 1]
        const r = next && O.mergeInto(this.root, id, next.id)
        if (r) this.commit(r.root, { id: r.focusId, offset: r.offset })
        return true
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        const edges = caretEdges(ta, mirror)
        const up = e.key === 'ArrowUp'
        if (up ? !edges.first : !edges.last) return false
        if (e.shiftKey) {
          this.startSelection(id)
          return true
        }
        const column = start - (ta.value.lastIndexOf('\n', start - 1) + 1)
        const { rows } = this
        const next = rows[rows.findIndex((r) => r.id === id) + (up ? -1 : 1)]
        if (!next) return false
        const lineStart = up ? next.text.lastIndexOf('\n') + 1 : 0
        const lineEnd = up ? next.text.length : (next.text + '\n').indexOf('\n')
        this.ws.setFocus(this.path, next.id, Math.min(lineStart + column, lineEnd))
        return true
      }
      case 'ArrowLeft':
        return start === 0 && end === 0 && !e.shiftKey && this.focusNeighbor(id, -1, -1)
      case 'ArrowRight':
        return start === ta.value.length && end === start && !e.shiftKey && this.focusNeighbor(id, 1, 0)
      case 'Escape':
        this.startSelection(id)
        return true
    }
    return false
  }

  selectionKey = (e: KeyboardEvent) => {
    const s = this.ws.selection
    if (!s || s.path !== this.path || isImeKey(e)) return
    const ids = this.selectedIds()
    if (!ids.length) return
    const handled = this.commonKey(e, s.head) || this.selectKey(e, s, ids)
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  private selectKey(e: KeyboardEvent, s: { anchor: string; head: string }, ids: string[]): boolean {
    const mod = modKey(e)
    const key = e.key.toLowerCase()
    if (mod && (key === 'c' || key === 'x')) {
      navigator.clipboard.writeText(this.markdownOf(ids)).then(
        () => key === 'x' && this.removeNodes(ids),
        () => this.ws.notify('クリップボードに書き込めませんでした。'),
      )
      return true
    }
    if (mod && key === 'a') {
      const siblings = O.parentOf(this.root, ids[0])!.children.filter((c) => !this.props.hidden?.(c))
      this.ws.select({ path: this.path, anchor: siblings[0].id, head: siblings.at(-1)!.id })
      return true
    }
    if (mod) return false
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowDown': {
        const dir = e.key === 'ArrowUp' ? -1 : 1
        const { rows } = this
        const from = rows.findIndex((r) => r.id === s.head)
        // 選んだ兄弟の子の中へは入らず、次に範囲が変わるノードまで飛ばす
        let i = from + dir
        if (dir > 0) {
          const inside = (id: string) =>
            O.locate(this.root, id)!.ancestors.some((a) => a.id === s.head)
          while (rows[i] && inside(rows[i].id)) i++
        }
        const next = rows[i]
        if (!next || this.isBase(next.id)) return true
        this.ws.select({ path: this.path, anchor: e.shiftKey ? s.anchor : next.id, head: next.id })
        return true
      }
      case 'Backspace':
      case 'Delete':
        this.removeNodes(ids)
        return true
      case 'Enter':
        this.ws.setFocus(this.path, s.head)
        return true
      case 'Escape':
        this.ws.select(null)
        return true
    }
    return false
  }

  // ---- ドラッグ ----

  bulletDown(e: PointerEvent, id: string) {
    if (e.button !== 0) return
    e.preventDefault()
    const selected = this.selectedIds()
    const ids = selected.includes(id) ? selected : [id]
    const { clientX, clientY } = e
    let drop: Drop | null = null
    let dragging = false
    const onMove = (m: PointerEvent) => {
      if (!dragging && Math.hypot(m.clientX - clientX, m.clientY - clientY) < 5) return
      dragging = true
      document.body.classList.add('dragging')
      drop = this.dropAt(m.clientX, m.clientY, ids)
      this.setDrop(drop)
    }
    const end = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      document.body.classList.remove('dragging')
      this.setDrop(null)
      if (!commit) return
      if (!dragging) this.props.onZoom?.(id)
      else if (drop) {
        this.ws.edit(this.path, { root: O.moveTo(this.root, ids, drop.id, drop.position) })
      }
    }
    const onUp = () => end(true)
    const onCancel = () => end(false)
    const onKey = (k: KeyboardEvent) => {
      if (k.key === 'Escape') end(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
  }

  private dropAt(x: number, y: number, ids: string[]): Drop | null {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-row]')
    if (!row || !this.el.current?.contains(row)) return null
    const id = row.dataset.row!
    const at = O.locate(this.root, id)
    if (!at || [...at.ancestors, at.node].some((n) => ids.includes(n.id))) return null
    if (this.isBase(id)) return { id, position: 'inside' }
    const box = row.getBoundingClientRect()
    if (y < box.top + box.height / 2) return { id, position: 'before' }
    const text = row.querySelector('.content')!.getBoundingClientRect()
    const open = at.node.children.length > 0 && !at.node.collapsed
    return { id, position: open || x > text.left + 24 ? 'inside' : 'after' }
  }
}

export function Outliner(props: Props) {
  const ws = useWorkspace()
  const [ctl] = useState(() => new Controller(ws))
  const [drop, setDrop] = useState<Drop | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  ctl.props = props
  ctl.setDrop = setDrop
  ctl.setMenu = setMenu
  const { base } = ctl

  const test = useMemo(() => parseQuery(props.query ?? ''), [props.query])
  const filter = test && filterOutline(base, test, props.hidden)
  // 絞り込み中に編集して条件から外れても、書いている行は消さない
  if (filter && ws.focus?.path === props.path) {
    const at = O.locate(ctl.root, ws.focus.id)
    if (at) for (const n of [...at.ancestors, at.node]) filter.shown.add(n.id)
  }
  ctl.shown = filter?.shown ?? null

  const selected = new Set(ctl.selectedIds())
  const focusId = ws.focus?.path === props.path ? ws.focus.id : null

  const render = (n: OutlineNode, isBase = false): preact.JSX.Element | null => {
    if (!isBase && (props.hidden?.(n) || (filter && !filter.shown.has(n.id)))) return null
    const open = isBase || filter || !n.collapsed
    return (
      <li key={n.id} class={isBase ? 'node base' : 'node'}>
        <Row
          ctl={ctl}
          node={n}
          isBase={isBase}
          focus={focusId === n.id ? ws.focus!.nonce : 0}
          selected={selected.has(n.id)}
          dim={!!filter && !filter.matched.has(n.id)}
          drop={drop?.id === n.id ? drop.position : null}
          version={ws.linkVersion}
        />
        {open && n.children.length > 0 && <ul>{n.children.map((c) => render(c))}</ul>}
      </li>
    )
  }

  const rows = props.showBase
    ? [render(base, true)]
    : base.children.map((c) => render(c)).filter((r) => r !== null)

  return (
    <div class="outliner" ref={ctl.el} tabIndex={-1} onKeyDown={ctl.selectionKey}>
      <ul class="top">{rows}</ul>
      {filter && filter.matched.size === 0 && <p class="empty">一致する行はありません。</p>}
      {!filter && (
        <button type="button" class="add-row" onClick={ctl.addLast}>
          {rows.length ? '＋' : (props.placeholder ?? 'ここに書く')}
        </button>
      )}
      {focusId && O.find(ctl.root, focusId) && (
        <EditBar
          actions={ctl.barActions(focusId)}
          target={`${ws.focus!.nonce}:${O.find(ctl.root, focusId)!.text}`}
        />
      )}
      {menu && <NodeMenu ctl={ctl} {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

export type OutlinerController = Controller

interface RowProps {
  ctl: Controller
  node: OutlineNode
  isBase: boolean
  focus: number
  selected: boolean
  dim: boolean
  drop: O.DropPosition | null
  /** 文書の増減で、リンク切れの表示を更新する */
  version: number
}

class Row extends Component<RowProps> {
  shouldComponentUpdate(next: RowProps) {
    const p = this.props
    return (Object.keys(next) as (keyof RowProps)[]).some((k) => next[k] !== p[k])
  }

  onContentClick = (e: MouseEvent) => {
    const { ctl, node } = this.props
    if ((e.target as Element).closest('a, button')) return
    if (!window.getSelection()?.isCollapsed) return
    if (e.shiftKey && ctl.ws.focus?.path === ctl.path) {
      const anchor = ctl.ws.focus.id
      ctl.ws.select({ path: ctl.path, anchor, head: node.id })
      ctl.el.current?.focus({ preventScroll: true })
      return
    }
    ctl.ws.setFocus(ctl.path, node.id, offsetFromPoint(e.clientX, e.clientY))
  }

  render({ ctl, node, isBase, focus, selected, dim, drop }: RowProps) {
    const hasChildren = node.children.length > 0
    const cls = ['row']
    if (selected) cls.push('selected')
    if (dim) cls.push('dim')
    if (node.checked) cls.push('done')
    if (drop) cls.push(`drop-${drop}`)
    return (
      <div class={cls.join(' ')} data-row={node.id}>
        {!isBase && (
          <>
            <button
              type="button"
              class="fold"
              tabIndex={-1}
              hidden={!hasChildren}
              aria-label={node.collapsed ? '展開する' : '折りたたむ'}
              onClick={() => ctl.ws.toggleCollapsed(ctl.path, node.id)}
            >
              <svg viewBox="0 0 10 10" class={node.collapsed ? '' : 'open'}>
                <path d="M3 1.5 7 5 3 8.5z" />
              </svg>
            </button>
            <button
              type="button"
              class={`bullet${hasChildren && node.collapsed ? ' closed' : ''}`}
              tabIndex={-1}
              aria-label="この項目を拡大する"
              onPointerDown={(e) => ctl.bulletDown(e, node.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                ctl.setMenu({ id: node.id, x: e.clientX, y: e.clientY })
              }}
            >
              {node.ordered !== undefined ? <span>{node.ordered}.</span> : <i />}
            </button>
          </>
        )}
        {node.checked !== null && (
          <input
            type="checkbox"
            tabIndex={-1}
            checked={node.checked}
            aria-label="完了"
            onChange={() => ctl.toggleDone(node)}
          />
        )}
        {focus ? (
          <Editor ctl={ctl} node={node} nonce={focus} />
        ) : (
          <div class="content" onClick={this.onContentClick}>
            {node.text ? <Inline text={node.text} path={ctl.path} onFilter={ctl.props.onFilter} /> : '\u200b'}
          </div>
        )}
        <button
          type="button"
          class="more"
          tabIndex={-1}
          aria-label="操作"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            ctl.setMenu({ id: node.id, x: box.right, y: box.bottom })
          }}
        >
          ⋯
        </button>
      </div>
    )
  }
}

let pointerDown = false
window.addEventListener('pointerdown', () => (pointerDown = true), true)
window.addEventListener('pointerup', () => (pointerDown = false), true)
window.addEventListener('pointercancel', () => (pointerDown = false), true)

function Editor({ ctl, node, nonce }: { ctl: Controller; node: OutlineNode; nonce: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  /** 押されているキーが、keydownで分かったか。Shiftつきの改行もここで見分ける */
  const known = useRef(false)

  useLayoutEffect(() => {
    const ta = ref.current!
    const { focus } = ctl.ws
    ta.focus({ preventScroll: true })
    const offset = !focus || focus.offset < 0 ? ta.value.length : focus.offset
    ta.setSelectionRange(offset, offset)
    ta.scrollIntoView({ block: 'nearest' })
  }, [nonce])

  // 離れるとき（ほかのノードへ移ったときを含む）に仕上げをする
  useLayoutEffect(() => () => queueMicrotask(() => ctl.finish(node.id)), [node.id])

  const onBlur = () => {
    if (!document.hasFocus()) return
    const ta = ref.current
    const clear = () => {
      // 階層を移すとtextareaが作り直され、古いほうのblurが遅れて届く
      if (ta?.isConnected && document.activeElement !== ta) ctl.ws.blur(node.id)
    }
    // 押した瞬間に表示へ戻すと行がずれて、クリックが別の要素に当たることがある
    if (pointerDown) window.addEventListener('pointerup', () => setTimeout(clear), { once: true })
    else setTimeout(clear)
  }

  const copy = (e: ClipboardEvent, cut: boolean) => {
    const ta = ref.current!
    if (ta.selectionStart !== ta.selectionEnd) return
    // 何も選んでいなければ、子も含めてノードごと扱う
    e.preventDefault()
    e.clipboardData?.setData('text/plain', ctl.markdownOf([node.id]))
    if (cut) ctl.removeNodes([node.id])
  }

  return (
    <div class="content editing">
      <div class="mirror" ref={mirror} aria-hidden="true">
        {node.text + '\u200b'}
      </div>
      <textarea
        ref={ref}
        rows={1}
        value={node.text}
        aria-label="項目の編集"
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => ctl.setText(node, e.currentTarget.value)}
        onKeyDown={(e) => {
          known.current = !isImeKey(e) || e.shiftKey
          ctl.editKey(e, node, mirror.current!)
        }}
        onKeyUp={() => (known.current = false)}
        onBeforeInput={(e) => {
          // メニューの「取り消す」から来るundo。キー操作はkeydownで処理済み
          const input = e as unknown as InputEvent
          const type = input.inputType
          if (type !== 'historyUndo' && type !== 'historyRedo') {
            if (!known.current) ctl.softInput(input, node, mirror.current!)
            return
          }
          e.preventDefault()
          type === 'historyUndo' ? ctl.ws.undo(ctl.path) : ctl.ws.redo(ctl.path)
        }}
        onPaste={(e) => {
          const text = e.clipboardData?.getData('text/plain') ?? ''
          if (!text.trim().includes('\n')) return
          e.preventDefault()
          ctl.paste(node.id, text)
        }}
        onCopy={(e) => copy(e, false)}
        onCut={(e) => copy(e, true)}
        onBlur={onBlur}
      />
    </div>
  )
}
