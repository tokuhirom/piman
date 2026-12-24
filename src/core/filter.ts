import { isDate } from './dates'
import { tokenize } from './inline'
import type { IsHidden, OutlineNode } from './outline'

const norm = (s: string) => s.normalize('NFKC').toLowerCase()

type Test = (n: OutlineNode) => boolean
const KEYWORDS: Record<string, Test> = {
  'is:open': (n) => n.checked === false,
  'is:done': (n) => n.checked === true,
}

const tokensOf = (n: OutlineNode, type: 'tag' | 'date') =>
  tokenize(n.text).filter((t) => t.type === type).map((t) => norm(t.label))

function dateTest(term: string): Test | null {
  const m = /^@(<=|>=|<|>)?(\d{4}(?:-\d{2}(?:-\d{2})?)?)$/.exec(term)
  if (!m) return null
  const [, op, value] = m
  if (op && !isDate(value)) return null
  return (n) =>
    tokensOf(n, 'date').some((t) => {
      const d = t.slice(1)
      if (op === '<') return d < value
      if (op === '<=') return d <= value
      if (op === '>') return d > value
      if (op === '>=') return d >= value
      return d.startsWith(value)
    })
}

/**
 * 空白区切りのAND検索。
 * #タグ、@2026-12（前方一致）、@<2026-12-31、is:open、is:done が使える
 */
export function parseQuery(query: string): Test | null {
  const terms = norm(query).split(/\s+/).filter(Boolean)
  if (!terms.length) return null
  const tests = terms.map((term): Test => {
    if (KEYWORDS[term]) return KEYWORDS[term]
    const date = dateTest(term)
    if (date) return date
    if (/^#[^\s#]+$/.test(term)) return (n) => tokensOf(n, 'tag').includes(term)
    return (n) => norm(n.text).includes(term)
  })
  return (n) => tests.every((t) => t(n))
}

export interface FilterResult {
  matched: Set<string>
  /** 一致したノードと、その祖先 */
  shown: Set<string>
}

export function filterOutline(base: OutlineNode, test: Test, hidden?: IsHidden): FilterResult {
  const matched = new Set<string>()
  const shown = new Set<string>()
  const walk = (n: OutlineNode): boolean => {
    let any = false
    for (const c of n.children) {
      if (hidden?.(c)) continue
      const hit = test(c)
      const below = walk(c)
      if (hit) matched.add(c.id)
      if (hit || below) {
        shown.add(c.id)
        any = true
      }
    }
    return any
  }
  walk(base)
  return { matched, shown }
}
