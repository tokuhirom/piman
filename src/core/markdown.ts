import { createNode, type OutlineNode } from './outline'

const ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)])(?:\s+(.*))?$/
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/
const ANCHOR = /(?:^|\s)\^(event-\S+|[A-Za-z0-9-]{4,})$/

const expandTabs = (line: string) =>
  line.replace(/^[\t ]+/, (ws) => {
    let out = ''
    for (const ch of ws) out += ch === '\t' ? ' '.repeat(4 - (out.length % 4)) : ' '
    return out
  })

const indentOf = (line: string) => line.length - line.trimStart().length

function fenceState(open: string | null, line: string): string | null {
  const m = FENCE.exec(line)
  if (!open) return m ? m[1] : null
  if (m && m[1][0] === open[0] && m[1].length >= open.length && line.trim() === m[1]) return null
  return open
}

/** 続き行の先頭がリスト記号に見えると子ノードと区別できないので、エスケープして保存する */
const escapeLine = (l: string) =>
  l.replace(/^(\s*)([-*+])(?=\s|$)/, '$1\\$2').replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
const unescapeLine = (l: string) =>
  l.replace(/^(\s*)\\([-*+])(?=\s|$)/, '$1$2').replace(/^(\s*\d{1,9})\\([.)])(?=\s|$)/, '$1$2')

/** Markdownの本文をアウトラインに変換する。リスト以外の段落や見出しもブロックとして残す */
export function parseOutline(src: string): OutlineNode {
  const root = createNode()
  /** 親子判定用。contentは本文が始まる桁 */
  const stack: { node: OutlineNode; indent: number; content: number }[] = []
  let block: OutlineNode | null = null
  let fence: string | null = null
  let blanks = 0

  for (const rawLine of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = expandTabs(rawLine)

    if (fence) {
      const top = stack.at(-1)
      const target = block ?? top?.node
      // リスト項目内のフェンスは、項目より浅い行が来たら閉じたとみなす
      const leaves = !block && top && line.trim() !== '' && indentOf(line) < top.content
      if (target && !leaves) {
        const cut = block ? 0 : top!.content
        const body = block ? rawLine : line.slice(Math.min(cut, indentOf(line)))
        target.text += '\n' + body
        fence = fenceState(fence, body)
        continue
      }
      fence = null
    }

    if (line.trim() === '') {
      blanks++
      continue
    }

    const m = ITEM.exec(line)
    if (m) {
      block = null
      const indent = m[1].length
      while (stack.length && indent < stack.at(-1)!.indent + 2) stack.pop()
      const node = createNode(m[4] ?? '')
      if (m[3]) node.ordered = Number(m[3])
      const check = /^\[([ xX])\](?:\s+|$)/.exec(node.text)
      if (check) {
        node.checked = check[1] !== ' '
        node.text = node.text.slice(check[0].length)
      }
      const anchor = ANCHOR.exec(node.text)
      if (anchor) {
        node.anchor = anchor[1]
        node.text = node.text.slice(0, anchor.index)
      }
      ;(stack.at(-1)?.node ?? root).children.push(node)
      stack.push({ node, indent, content: indent + (m[2] ?? m[3] + '.').length + 1 })
      fence = fenceState(null, node.text)
      blanks = 0
      continue
    }

    const indent = indentOf(line)
    while (stack.length && indent < stack.at(-1)!.indent + 2) stack.pop()
    const top = stack.at(-1)
    if (top) {
      const body = line.slice(Math.min(top.content, indent))
      top.node.text += '\n'.repeat(blanks + 1) + unescapeLine(body)
      fence = fenceState(null, body)
    } else {
      if (block && blanks === 0) block.text += '\n' + rawLine
      else {
        block = createNode(rawLine, { block: true })
        root.children.push(block)
      }
      fence = fenceState(null, rawLine)
    }
    blanks = 0
  }
  return root
}

/** 閉じていないフェンスが後ろのノードを飲み込まないように閉じる */
function linesOf(text: string): { line: string; code: boolean }[] {
  let fence: string | null = null
  const out = text.split('\n').map((line) => {
    const was = fence
    fence = fenceState(fence, line)
    return { line, code: was !== null }
  })
  if (fence) out.push({ line: fence, code: true })
  return out
}

function writeItem(n: OutlineNode, indent: string, order: number | null, out: string[]) {
  const marker = order === null ? '- ' : `${order}. `
  const pad = indent + ' '.repeat(marker.length)
  const [first, ...rest] = linesOf(n.text)
  const parts: string[] = []
  if (n.checked !== null) parts.push(n.checked ? '[x]' : '[ ]')
  if (first.line) parts.push(first.line)
  if (n.anchor) parts.push('^' + n.anchor)
  out.push((indent + marker + parts.join(' ')).trimEnd())
  for (const { line, code } of rest) {
    out.push(line.trim() === '' ? '' : pad + (code ? line : escapeLine(line)))
  }
  writeItems(n.children, pad, out)
}

function writeItems(nodes: OutlineNode[], indent: string, out: string[]) {
  let prev: number | null = null
  for (const c of nodes) {
    const order: number | null =
      c.ordered === undefined ? null : prev === null ? c.ordered : prev + 1
    writeItem(c, indent, order, out)
    prev = order
  }
}

/** ノードの並びをMarkdownにする。末尾に改行は付けない */
export function serializeNodes(nodes: OutlineNode[]): string {
  const chunks: string[] = []
  let run: OutlineNode[] = []
  const flush = () => {
    if (!run.length) return
    const out: string[] = []
    writeItems(run, '', out)
    chunks.push(out.join('\n'))
    run = []
  }
  for (const n of nodes) {
    // 子やチェックを持ったブロックは、リスト項目にしないと構造を表せない
    if (n.block && !n.children.length && n.checked === null && !n.anchor) {
      flush()
      if (n.text.trim()) chunks.push(linesOf(n.text).map((l) => l.line).join('\n'))
    } else run.push(n)
  }
  flush()
  return chunks.join('\n\n')
}

export const EVENT_PREFIX = 'event-'
export const eventAnchor = (eventId: string) => EVENT_PREFIX + encodeURIComponent(eventId)

const isBlank = (n: OutlineNode): boolean =>
  n.text.trim() === '' && n.checked === null && n.children.every(isBlank)

export function serializeOutline(root: OutlineNode): string {
  // メモを書かずに閉じた予定は、ファイルに残さない
  const nodes = root.children.filter(
    (n) => !(n.anchor?.startsWith(EVENT_PREFIX) && n.children.every(isBlank)),
  )
  if (nodes.every(isBlank)) return ''
  return serializeNodes(nodes) + '\n'
}

/** 貼り付け用。リスト記号のない複数行は、1行を1ノードとし、字下げを階層とみなす */
export function parsePasted(src: string): OutlineNode[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const structured = lines.some((l) => ITEM.test(l) || FENCE.test(l))
  const text = structured
    ? lines.join('\n')
    : lines
        .filter((l) => l.trim())
        .map((l) => expandTabs(l).replace(/^( *)/, '$1- '))
        .join('\n')
  return parseOutline(text).children
}
