import { parseOutline, serializeOutline } from './markdown'
import type { OutlineNode } from './outline'

/** frontmatterの1項目。知らないキーや入れ子も壊さないよう、元の行をそのまま持つ */
interface MetaEntry {
  key: string | null
  raw: string
}
export type Meta = readonly MetaEntry[]

export interface Doc {
  path: string
  meta: Meta
  root: OutlineNode
}

export function parseDoc(path: string, src: string): Doc {
  const text = src.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const m = /^---\n([\s\S]*?\n)?---(?:\n|$)/.exec(text)
  const meta: MetaEntry[] = []
  if (m) {
    for (const line of (m[1] ?? '').split('\n').slice(0, -1)) {
      const kv = /^([\w-]+):/.exec(line)
      const last = meta.at(-1)
      if (!kv && last) last.raw += '\n' + line
      else meta.push({ key: kv?.[1] ?? null, raw: line })
    }
  }
  return { path, meta, root: parseOutline(m ? text.slice(m[0].length) : text) }
}

export function serializeDoc(doc: Doc): string {
  const body = serializeOutline(doc.root)
  if (!doc.meta.length) return body
  const head = `---\n${doc.meta.map((e) => e.raw).join('\n')}\n---\n`
  return body ? `${head}\n${body}` : head
}

export function getMeta(meta: Meta, key: string): string | null {
  const raw = meta.find((e) => e.key === key)?.raw
  if (raw === undefined) return null
  return scalar(raw.slice(raw.indexOf(':') + 1).trim())
}

function scalar(value: string): string | null {
  const quoted = /^"((?:[^"\\]|\\.)*)"|^'((?:[^']|'')*)'/.exec(value)
  if (quoted) {
    return quoted[1] !== undefined
      ? quoted[1].replace(/\\(.)/g, '$1')
      : quoted[2].replace(/''/g, "'")
  }
  return value.replace(/(^|\s)#.*$/, '').trim() || null
}

/** nullを渡すと項目を消す */
export function setMeta(meta: Meta, key: string, value: string | null): Meta {
  if (value === null) return replace(meta, key, null)
  return replace(meta, key, /^[\w.+:-]+$/.test(value) ? value : JSON.stringify(value))
}

function replace(meta: Meta, key: string, yaml: string | null): Meta {
  const line = yaml === null ? [] : [{ key, raw: `${key}: ${yaml}` }]
  if (!meta.some((e) => e.key === key)) return [...meta, ...line]
  return meta.flatMap((e) => {
    if (e.key !== key) return [e]
    // 項目の下に書かれたコメントは、値を変えても残す
    const comments = e.raw.split('\n').slice(1).filter((l) => l.startsWith('#'))
    return [...line, ...comments.map((raw) => ({ key: null, raw }))]
  })
}

/** 文字列1つ、[a, b]、「- a」の並びのどれで書かれていても、リストとして読む */
export function getMetaList(meta: Meta, key: string): string[] {
  const raw = meta.find((e) => e.key === key)?.raw
  if (raw === undefined) return []
  const [first, ...rest] = raw.split('\n')
  const value = first.slice(first.indexOf(':') + 1).trim()
  let items = [value]
  if (value.startsWith('[')) {
    const flow = [value, ...rest].join(' ')
    items = flow.slice(1, flow.lastIndexOf(']')).match(/\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+)/g) ?? []
  } else if (!value || value.startsWith('#')) {
    items = rest.flatMap((l) => /^\s*-\s+(.*)$/.exec(l)?.[1] ?? [])
  }
  return items.map((i) => scalar(i.trim()) ?? '').filter(Boolean)
}

export function setMetaList(meta: Meta, key: string, items: string[]): Meta {
  if (!items.length) return replace(meta, key, null)
  const quote = (s: string) => (/^[\p{L}_][\p{L}\p{N}_/.-]*$/u.test(s) ? s : JSON.stringify(s))
  return replace(meta, key, `[${items.map(quote).join(', ')}]`)
}

export const isHtml = (path: string) => /\.html?$/i.test(path)
export const titleOf = (path: string) => path.replace(/^.*\//, '').replace(/\.(md|html?)$/i, '')
/** ファイルのあるフォルダ（例: notes/調査） */
export const folderOf = (path: string) => path.replace(/\/[^/]*$/, '')

/** ファイル名やリンク記法で特別な意味を持つ文字を全角にする */
export function escapeFileName(title: string): string {
  const wide: Record<string, string> = {
    '/': '／', '\\': '＼', ':': '：', '*': '＊', '?': '？', '"': '”', '<': '＜', '>': '＞',
    '|': '｜', '#': '＃', '^': '＾', '[': '［', ']': '］',
  }
  return title
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/[/\\:*?"<>|#^[\]]/g, (c) => wide[c])
    .trim()
    .replace(/^\.+/, '')
}

/** タイトルをファイル名にする */
export function toFileName(title: string): string {
  let name = escapeFileName(title)
  // 多くのファイルシステムの上限は255バイト。拡張子と重複回避の番号の分を空けておく
  const size = (s: string) => new TextEncoder().encode(s).length
  if (size(name) > 200) {
    const chars = [...name]
    while (size(chars.join('')) > 197) chars.pop()
    name = chars.join('') + '…'
  }
  return name || '無題'
}
