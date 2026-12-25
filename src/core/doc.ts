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
  const value = raw.slice(raw.indexOf(':') + 1).trim()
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
  const rest = meta.filter((e) => e.key !== key)
  if (value === null) return rest
  const safe = /^[\w.+:-]+$/.test(value) ? value : JSON.stringify(value)
  const entry = { key, raw: `${key}: ${safe}` }
  return meta.some((e) => e.key === key)
    ? meta.map((e) => (e.key === key ? entry : e))
    : [...meta, entry]
}

export const isHtml = (path: string) => /\.html?$/i.test(path)
export const titleOf = (path: string) => path.replace(/^.*\//, '').replace(/\.(md|html?)$/i, '')
/** ファイルのあるフォルダ（例: notes/調査） */
export const folderOf = (path: string) => path.replace(/\/[^/]*$/, '')

/** ファイル名やリンク記法で特別な意味を持つ文字を全角にして、タイトルをファイル名にする */
export function toFileName(title: string): string {
  const wide: Record<string, string> = {
    '/': '／', '\\': '＼', ':': '：', '*': '＊', '?': '？', '"': '”', '<': '＜', '>': '＞',
    '|': '｜', '#': '＃', '^': '＾', '[': '［', ']': '］',
  }
  let name = title
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/[/\\:*?"<>|#^[\]]/g, (c) => wide[c])
    .trim()
    .replace(/^\.+/, '')
  // 多くのファイルシステムの上限は255バイト。拡張子と重複回避の番号の分を空けておく
  const size = (s: string) => new TextEncoder().encode(s).length
  if (size(name) > 200) {
    const chars = [...name]
    while (size(chars.join('')) > 197) chars.pop()
    name = chars.join('') + '…'
  }
  return name || '無題'
}
