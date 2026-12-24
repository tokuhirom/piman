import { describe, expect, it } from 'vitest'
import { getMeta, parseDoc, serializeDoc, setMeta, toFileName } from '../src/core/doc'
import { parseOutline, parsePasted, serializeNodes, serializeOutline } from '../src/core/markdown'
import { createNode, type OutlineNode } from '../src/core/outline'

const shape = (n: OutlineNode): unknown[] =>
  n.children.map((c) => (c.children.length ? [c.text, shape(c)] : c.text))
const roundTrip = (s: string) => serializeOutline(parseOutline(s))

describe('アウトラインの読み書き', () => {
  it.each([
    ['入れ子とチェックボックス', '- a\n  - [ ] b\n    - [x] c\n- d\n'],
    ['見出しと段落', '# 見出し\n\n段落の1行目\n2行目\n\n- a\n  - b\n\n## 次\n\n- c\n'],
    ['番号付きリスト', '3. a\n   - x\n4. b\n'],
    ['項目の続き行', '- a\n  続き\n\n  空行のあと\n  - b\n'],
    ['項目内のコード', '- 例\n  ```sh\n  - これは項目ではない\n    # 字下げ\n\n  ls\n  ```\n  - 子\n'],
    ['文書直下のコード', '```\n- a\n\n  b\n```\n\n- c\n'],
    ['表', '| a | b |\n|---|---|\n| 1 | 2 |\n'],
    ['アンカー', '- a ^abc123\n- 会議 ^event-x%2Fy\n  - メモ\n'],
    ['空の項目', '- a\n-\n- b\n'],
    ['空のチェックボックス', '- [ ]\n- [x] a\n'],
  ])('%sはそのまま戻る', (_, src) => {
    expect(roundTrip(src)).toBe(src)
  })

  it('タブや4桁の字下げ、別の記号も階層として読む', () => {
    expect(shape(parseOutline('* a\n\t* b\n\t\t* c\n* d'))).toEqual([['a', [['b', ['c']]]], 'd'])
    expect(shape(parseOutline('- a\n    - b\n        - c\n    - d'))).toEqual([['a', [['b', ['c']], 'd']]])
  })

  it('続き行がリスト記号で始まっていても、子ノードに化けない', () => {
    const root = createNode('', { children: [createNode('a\n- b\n1. c')] })
    const out = serializeOutline(root)
    expect(shape(parseOutline(out))).toEqual(['a\n- b\n1. c'])
    expect(roundTrip(out)).toBe(out)
  })

  it('閉じていないコードフェンスが、後ろの項目を飲み込まない', () => {
    const root = createNode('', {
      children: [createNode('```', { children: [createNode('子')] }), createNode('次')],
    })
    expect(shape(parseOutline(serializeOutline(root)))).toEqual([['```\n```', ['子']], '次'])
  })

  it('数式のような ^2 はアンカーとみなさない', () => {
    expect(parseOutline('- x ^2').children[0]).toMatchObject({ text: 'x ^2' })
  })

  it('書かれていない予定メモは保存しない', () => {
    expect(roundTrip('- 会議 ^event-1\n  -\n')).toBe('')
    expect(roundTrip('- 日記\n- 会議 ^event-1\n  - メモ\n')).toContain('メモ')
  })
})

describe('貼り付け', () => {
  it('Markdownのリストは階層になる', () => {
    expect(shape({ children: parsePasted('- a\n  - b\n- c') } as OutlineNode)).toEqual([['a', ['b']], 'c'])
  })
  it('記号のない複数行は、字下げを階層とみなす', () => {
    expect(shape({ children: parsePasted('a\n\tb\n\nc\n') } as OutlineNode)).toEqual([['a', ['b']], 'c'])
  })
  it('コピーしたものを貼ると元に戻る', () => {
    const src = '- a\n  - [x] b'
    expect(serializeNodes(parsePasted(src))).toBe(src)
  })
})

describe('frontmatter', () => {
  const src = '---\nid: x\ntags:\n  - a\n  - b\n# メモ\nstatus: "in: progress" \n---\n\n- 本文\n'

  it('知らない項目やコメントも、そのまま残す', () => {
    const doc = parseDoc('tasks/a.md', src)
    expect(serializeDoc(doc)).toBe(src)
    expect(getMeta(doc.meta, 'status')).toBe('in: progress')
    const next = serializeDoc({ ...doc, meta: setMeta(doc.meta, 'status', 'done') })
    expect(next).toBe(src.replace('"in: progress" ', 'done'))
  })

  it('値の後ろのコメントは読まず、nullで項目を消す', () => {
    const { meta } = parseDoc('a.md', '---\ndue: 2026-12-25 # 仮\nreview:\n---\n')
    expect(getMeta(meta, 'due')).toBe('2026-12-25')
    expect(getMeta(meta, 'review')).toBeNull()
    expect(getMeta(setMeta(meta, 'due', null), 'due')).toBeNull()
  })

  it('frontmatterのない文書や、空のfrontmatterも扱える', () => {
    expect(serializeDoc(parseDoc('a.md', '- a\n'))).toBe('- a\n')
    expect(parseDoc('a.md', '---\n---\n- a\n').root.children).toHaveLength(1)
  })
})

describe('ファイル名', () => {
  it('使えない文字は全角にする', () => {
    expect(toFileName('a/b: c?')).toBe('a／b： c？')
    expect(toFileName('..')).toBe('無題')
  })
  it('255バイトに収まる', () => {
    const name = toFileName('あ'.repeat(200))
    expect(new TextEncoder().encode(name + ' (2).md').length).toBeLessThan(255)
  })
})
