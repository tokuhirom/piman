/** ノード内の装飾、リンク、タグ、日付を取り出す */
export type TokenType =
  | 'text' | 'code' | 'link' | 'wiki' | 'bold' | 'strike' | 'tag' | 'date'

export interface Token {
  type: TokenType
  /** 元の文字列での位置 */
  start: number
  end: number
  /** 表示する文字列と、その元の文字列での開始位置 */
  label: string
  labelStart: number
  target?: string
}

const PATTERN = new RegExp(
  [
    '(?<code>`[^`\\n]+`)',
    '(?<md>\\[[^\\[\\]\\n]+\\]\\([^()\\s]+(?:\\([^()\\s]*\\)[^()\\s]*)*\\))',
    '(?<wiki>\\[\\[[^\\[\\]\\n]+\\]\\])',
    '(?<url>https?://[^\\s<>"「」『』（）【】、。]+)',
    '(?<bold>\\*\\*[^*\\n]+\\*\\*)',
    '(?<strike>~~[^~\\n]+~~)',
    '(?<tag>(?<=^|\\s)#[^\\s#]+)',
    '(?<date>(?<=^|\\s)@\\d{4}-\\d{2}-\\d{2}(?!\\d))',
  ].join('|'),
  'gm',
)

export function tokenize(text: string): Token[] {
  const out: Token[] = []
  let pos = 0
  const plain = (end: number) => {
    if (end > pos)
      out.push({ type: 'text', start: pos, end, label: text.slice(pos, end), labelStart: pos })
  }
  for (const m of text.matchAll(PATTERN)) {
    const g = m.groups!
    const start = m.index
    let raw = m[0]
    let token: Token
    const wrap = (type: TokenType, n: number): Token => ({
      type, start, end: start + raw.length, label: raw.slice(n, raw.length - n), labelStart: start + n,
    })
    if (g.code) token = wrap('code', 1)
    else if (g.bold) token = wrap('bold', 2)
    else if (g.strike) token = wrap('strike', 2)
    else if (g.wiki) {
      const inner = raw.slice(2, -2)
      const bar = inner.indexOf('|')
      token = { ...wrap('wiki', 2), target: bar < 0 ? inner : inner.slice(0, bar) }
      if (bar >= 0) {
        token.label = inner.slice(bar + 1)
        token.labelStart = start + 3 + bar
      }
    } else if (g.md) {
      const close = raw.indexOf('](')
      token = {
        type: 'link', start, end: start + raw.length,
        label: raw.slice(1, close), labelStart: start + 1, target: raw.slice(close + 2, -1),
      }
    } else if (g.url) {
      // 文末の記号や、対応する開きのない閉じ括弧はURLに含めない
      raw = raw.replace(/[.,;:!?'*]+$/, '')
      while (raw.endsWith(')') && raw.split('(').length < raw.split(')').length)
        raw = raw.slice(0, -1)
      token = { ...wrap('link', 0), target: raw }
    } else {
      token = wrap(g.tag ? 'tag' : 'date', 0)
      token.target = raw
    }
    plain(start)
    out.push(token)
    pos = token.end
  }
  plain(text.length)
  return out
}

/** javascript: などを踏ませないため、開いてよいURLだけを返す */
export const safeUrl = (url: string): string | null =>
  /^(https?:\/\/|mailto:)/i.test(url) ? url : null
