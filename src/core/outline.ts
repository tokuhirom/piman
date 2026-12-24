/** アウトラインの木構造と、それに対する純粋な編集操作。すべて新しい木を返す。 */

export interface OutlineNode {
  /** 実行中だけ有効なID。ファイルには書き出さない */
  id: string
  text: string
  /** null はチェックボックスなし */
  checked: boolean | null
  collapsed: boolean
  children: OutlineNode[]
  /** ファイル内アンカー（行末の ^xxx）。参照されるノードにだけ付く */
  anchor?: string
  /** 番号付きリストの番号 */
  ordered?: number
  /** 見出しや段落など、リストではないMarkdownブロック */
  block?: boolean
}

let seq = 0
export const newId = (): string => `n${++seq}`

export function createNode(text = '', init: Partial<OutlineNode> = {}): OutlineNode {
  return { id: newId(), text, checked: null, collapsed: false, children: [], ...init }
}

export interface Located {
  node: OutlineNode
  /** 根から親までの並び */
  ancestors: OutlineNode[]
  index: number
}

export function locate(root: OutlineNode, id: string): Located | null {
  if (root.id === id) return { node: root, ancestors: [], index: -1 }
  const walk = (parent: OutlineNode, ancestors: OutlineNode[]): Located | null => {
    const chain = [...ancestors, parent]
    for (let i = 0; i < parent.children.length; i++) {
      const node = parent.children[i]
      if (node.id === id) return { node, ancestors: chain, index: i }
      const hit = walk(node, chain)
      if (hit) return hit
    }
    return null
  }
  return walk(root, [])
}

export const find = (root: OutlineNode, id: string) => locate(root, id)?.node ?? null

export function parentOf(root: OutlineNode, id: string): OutlineNode | null {
  return locate(root, id)?.ancestors.at(-1) ?? null
}

/** idのノードだけを差し替える。変わらない枝は同じ参照のまま残す */
export function update(
  root: OutlineNode,
  id: string,
  fn: (n: OutlineNode) => OutlineNode,
): OutlineNode {
  if (root.id === id) return fn(root)
  let changed = false
  const children = root.children.map((c) => {
    if (changed) return c
    const next = update(c, id, fn)
    if (next !== c) changed = true
    return next
  })
  return changed ? { ...root, children } : root
}

export const patch = (root: OutlineNode, id: string, p: Partial<OutlineNode>) =>
  update(root, id, (n) => ({ ...n, ...p }))

export function insert(
  root: OutlineNode,
  parentId: string,
  index: number,
  nodes: OutlineNode[],
): OutlineNode {
  return update(root, parentId, (p) => ({
    ...p,
    children: [...p.children.slice(0, index), ...nodes, ...p.children.slice(index)],
  }))
}

export function insertAfter(root: OutlineNode, id: string, nodes: OutlineNode[]): OutlineNode {
  const at = locate(root, id)
  const parent = at?.ancestors.at(-1)
  if (!at || !parent) return root
  return insert(root, parent.id, at.index + 1, nodes)
}

export function remove(root: OutlineNode, ids: string[]): OutlineNode {
  const set = new Set(ids)
  const walk = (n: OutlineNode): OutlineNode => {
    let changed = false
    const children: OutlineNode[] = []
    for (const c of n.children) {
      if (set.has(c.id)) {
        changed = true
        continue
      }
      const next = walk(c)
      if (next !== c) changed = true
      children.push(next)
    }
    return changed ? { ...n, children } : n
  }
  return walk(root)
}

export type IsHidden = (n: OutlineNode) => boolean
const neverHidden: IsHidden = () => false

function neighbor(parent: OutlineNode, from: number, dir: -1 | 1, hidden: IsHidden) {
  for (let i = from + dir; i >= 0 && i < parent.children.length; i += dir) {
    if (!hidden(parent.children[i])) return parent.children[i]
  }
  return null
}

/** idsは同じ親を持つ連続した兄弟。1つ上の兄弟の子にする */
export function indent(root: OutlineNode, ids: string[], hidden = neverHidden): OutlineNode {
  const first = locate(root, ids[0])
  const parent = first?.ancestors.at(-1)
  if (!first || !parent) return root
  const prev = neighbor(parent, first.index, -1, hidden)
  if (!prev) return root
  const nodes = parent.children.filter((c) => ids.includes(c.id))
  return update(remove(root, ids), prev.id, (p) => ({
    ...p,
    collapsed: false,
    children: [...p.children, ...nodes],
  }))
}

/** 親の直後へ出す。limitIdの直下からは出さない */
export function outdent(root: OutlineNode, ids: string[], limitId: string): OutlineNode {
  const first = locate(root, ids[0])
  const parent = first?.ancestors.at(-1)
  if (!first || !parent || parent.id === limitId || parent.id === root.id) return root
  const nodes = parent.children.filter((c) => ids.includes(c.id))
  return insertAfter(remove(root, ids), parent.id, nodes)
}

/** 兄弟の中で上下に動かす */
export function move(
  root: OutlineNode,
  ids: string[],
  dir: -1 | 1,
  hidden = neverHidden,
): OutlineNode {
  const edge = locate(root, dir < 0 ? ids[0] : ids[ids.length - 1])
  const parent = edge?.ancestors.at(-1)
  if (!edge || !parent) return root
  const target = neighbor(parent, edge.index, dir, hidden)
  if (!target) return root
  return moveTo(root, ids, target.id, dir < 0 ? 'before' : 'after')
}

export type DropPosition = 'before' | 'after' | 'inside'

export function moveTo(
  root: OutlineNode,
  ids: string[],
  targetId: string,
  position: DropPosition,
): OutlineNode {
  const target = locate(root, targetId)
  if (!target || ids.includes(targetId)) return root
  // 自分の子孫の中へは動かせない
  if (target.ancestors.some((a) => ids.includes(a.id))) return root
  const nodes = ids.map((id) => find(root, id)).filter((n): n is OutlineNode => n !== null)
  const without = remove(root, ids)
  if (position === 'inside') {
    return update(without, targetId, (p) => ({
      ...p,
      collapsed: false,
      children: [...nodes, ...p.children],
    }))
  }
  const at = locate(without, targetId)!
  const parent = at.ancestors.at(-1)
  if (!parent) return root
  return insert(without, parent.id, at.index + (position === 'after' ? 1 : 0), nodes)
}

export interface EditResult {
  root: OutlineNode
  focusId: string
  offset: number
}

/** Enterの動作。asRootは、ズーム中の根のように兄弟を作れないノードのとき */
export function split(root: OutlineNode, id: string, offset: number, asRoot = false): EditResult {
  const at = locate(root, id)
  if (!at) return { root, focusId: id, offset }
  const { node } = at
  const before = node.text.slice(0, offset)
  const after = node.text.slice(offset)
  const inherit = {
    checked: node.checked === null ? null : false,
    ordered: node.ordered === undefined ? undefined : node.ordered + 1,
  }
  const openChildren = node.children.length > 0 && !node.collapsed
  if (asRoot || (openChildren && after === '')) {
    const child = createNode(after)
    const next = update(root, id, (n) => ({
      ...n,
      text: before,
      collapsed: false,
      children: [child, ...n.children],
    }))
    return { root: next, focusId: child.id, offset: 0 }
  }
  if (before === '' && after !== '') {
    // 行頭のEnterは、子やチェック状態を動かさずに上へ空行を足す
    const above = createNode('', { ...inherit, ordered: node.ordered })
    const parent = at.ancestors.at(-1)!
    return { root: insert(root, parent.id, at.index, [above]), focusId: id, offset: 0 }
  }
  const sibling = createNode(after, inherit)
  if (openChildren) {
    // 途中で割ったときは、後半が子を引き継ぐ
    sibling.children = node.children
    const next = patch(root, id, { text: before, children: [] })
    return { root: insertAfter(next, id, [sibling]), focusId: sibling.id, offset: 0 }
  }
  const next = patch(root, id, { text: before })
  return { root: insertAfter(next, id, [sibling]), focusId: sibling.id, offset: 0 }
}

/** idを、表示上ひとつ前のノードprevIdの末尾につなげる */
export function mergeInto(root: OutlineNode, prevId: string, id: string): EditResult | null {
  const at = locate(root, id)
  const prev = find(root, prevId)
  if (!at || !prev) return null
  const { node } = at
  const offset = prev.text.length
  const isParent = at.ancestors.at(-1)?.id === prevId
  // 折りたたまれた子の中へ見えないまま混ざるのを防ぐ
  if (!isParent && prev.collapsed && prev.children.length && node.children.length) return null
  // 参照されているノードが空ノードに吸収されるときは、アンカーごと引き継ぐ
  if (node.anchor && prev.anchor) return null
  const next = update(remove(root, [id]), prevId, (p) => ({
    ...p,
    text: p.text + node.text,
    checked: p.text === '' && p.checked === null ? node.checked : p.checked,
    anchor: p.anchor ?? node.anchor,
    children: isParent
      ? [...p.children.slice(0, at.index), ...node.children, ...p.children.slice(at.index)]
      : [...p.children, ...node.children],
  }))
  return { root: next, focusId: prevId, offset }
}

export interface VisibleOptions {
  hidden?: IsHidden
  /** 絞り込み中に表示するノード。指定すると折りたたみを無視する */
  only?: Set<string> | null
}

/** 画面に見えている順に並べる（baseは含まない） */
export function visible(base: OutlineNode, opts: VisibleOptions = {}): OutlineNode[] {
  const out: OutlineNode[] = []
  const walk = (n: OutlineNode) => {
    for (const c of n.children) {
      if (opts.hidden?.(c)) continue
      if (opts.only && !opts.only.has(c.id)) continue
      out.push(c)
      if (opts.only || !c.collapsed) walk(c)
    }
  }
  walk(base)
  return out
}

export function* iterate(root: OutlineNode): Generator<OutlineNode> {
  for (const c of root.children) {
    yield c
    yield* iterate(c)
  }
}

/** 2つのノードを含む、同じ親を持つ兄弟の範囲を返す */
export function siblingRange(root: OutlineNode, a: string, b: string): string[] {
  const la = locate(root, a)
  const lb = locate(root, b)
  if (!la || !lb) return []
  const pa = [...la.ancestors, la.node]
  const pb = [...lb.ancestors, lb.node]
  let i = 0
  while (i < pa.length && i < pb.length && pa[i].id === pb[i].id) i++
  // 片方がもう片方の祖先なら、祖先ごと選ぶ
  if (i === pa.length) return [a]
  if (i === pb.length) return [b]
  const siblings = pa[i - 1].children
  const x = siblings.findIndex((c) => c.id === pa[i].id)
  const y = siblings.findIndex((c) => c.id === pb[i].id)
  return siblings.slice(Math.min(x, y), Math.max(x, y) + 1).map((c) => c.id)
}

/** 読み直した木に、内容が同じノードの実行時IDと折りたたみ状態を引き継ぐ */
export function reconcile(prev: OutlineNode, next: OutlineNode): OutlineNode {
  const rest = [...prev.children]
  const matched = next.children.map((c) => {
    const i = rest.findIndex((p) => (c.anchor ? p.anchor === c.anchor : p.text === c.text))
    return i < 0 ? null : rest.splice(i, 1)[0]
  })
  const children = next.children.map((c, i) => {
    const same = matched[i]
    return same ? reconcile(same, c) : c
  })
  return { ...next, id: prev.id, collapsed: prev.collapsed, children }
}
