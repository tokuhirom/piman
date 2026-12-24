import { describe, expect, it } from 'vitest'
import { filterOutline, parseQuery } from '../src/core/filter'
import { tokenize } from '../src/core/inline'
import { parseOutline, serializeOutline } from '../src/core/markdown'
import * as O from '../src/core/outline'

const tree = (src: string) => parseOutline(src)
const id = (root: O.OutlineNode, text: string) => [...O.iterate(root)].find((n) => n.text === text)!.id
const md = (root: O.OutlineNode) => serializeOutline(root)

describe('階層と並べ替え', () => {
  const root = tree('- a\n- b\n  - c\n- d\n')

  it('字下げと字上げ', () => {
    const r = O.indent(root, [id(root, 'd')])
    expect(md(r)).toBe('- a\n- b\n  - c\n  - d\n')
    expect(md(O.outdent(r, [id(root, 'd')], root.id))).toBe(md(root))
    expect(O.indent(root, [id(root, 'a')])).toBe(root)
    expect(O.outdent(root, [id(root, 'c')], id(root, 'b'))).toBe(root)
  })

  it('複数の兄弟をまとめて動かす', () => {
    const ids = [id(root, 'b'), id(root, 'd')]
    expect(md(O.move(root, ids, -1))).toBe('- b\n  - c\n- d\n- a\n')
    expect(md(O.indent(root, ids))).toBe('- a\n  - b\n    - c\n  - d\n')
  })

  it('隠れたノードをまたいで動かす', () => {
    const hidden = (n: O.OutlineNode) => n.text === 'b'
    expect(md(O.move(root, [id(root, 'd')], -1, hidden))).toBe('- d\n- a\n- b\n  - c\n')
    expect(md(O.indent(root, [id(root, 'd')], hidden))).toBe('- a\n  - d\n- b\n  - c\n')
  })

  it('自分の子孫の中へは動かせない', () => {
    expect(O.moveTo(root, [id(root, 'b')], id(root, 'c'), 'inside')).toBe(root)
    expect(md(O.moveTo(root, [id(root, 'a')], id(root, 'c'), 'after'))).toBe('- b\n  - c\n  - a\n- d\n')
  })
})

describe('分割と結合', () => {
  it('末尾のEnterは、子が見えていれば先頭の子、なければ次の兄弟を作る', () => {
    const root = tree('- ab\n  - c\n- d\n')
    expect(md(O.split(root, id(root, 'ab'), 2).root)).toBe('- ab\n  -\n  - c\n- d\n')
    expect(md(O.split(root, id(root, 'd'), 1).root)).toBe('- ab\n  - c\n- d\n-\n')
  })

  it('途中で割ると後半が子を引き継ぎ、行頭では上に空行が入る', () => {
    const root = tree('- [x] ab\n  - c\n')
    expect(md(O.split(root, id(root, 'ab'), 1).root)).toBe('- [x] a\n- [ ] b\n  - c\n')
    expect(md(O.split(root, id(root, 'ab'), 0).root)).toBe('- [ ]\n- [x] ab\n  - c\n')
  })

  it('結合しても子は失われない', () => {
    const root = tree('- a\n- b\n  - c\n')
    const r = O.mergeInto(root, id(root, 'a'), id(root, 'b'))!
    expect(md(r.root)).toBe('- ab\n  - c\n')
    expect(r.offset).toBe(1)
    const up = O.mergeInto(root, id(root, 'b'), id(root, 'c'))!
    expect(md(up.root)).toBe('- a\n- bc\n')
  })
})

it('読み直しても、同じ内容のノードはIDを保つ', () => {
  const a = tree('- a\n- b\n  - c\n')
  const b = O.reconcile(a, tree('- new\n- a\n- b\n  - c\n  - d\n'))
  for (const t of ['a', 'b', 'c']) expect(id(b, t)).toBe(id(a, t))
})

describe('検索', () => {
  const root = tree('- 旅行 #旅行\n  - 宿 @2026-12-25\n- [ ] 資料 #旅行記\n- [x] ＡＢＣ @2027-01-05\n')
  const hits = (q: string) => {
    const { matched } = filterOutline(root, parseQuery(q)!)
    return [...O.iterate(root)].filter((n) => matched.has(n.id)).map((n) => n.text.split(' ')[0])
  }
  it.each([
    ['#旅行', ['旅行']],
    ['旅行', ['旅行', '資料']],
    ['@2026-12', ['宿']],
    ['@>2026-12-31', ['ＡＢＣ']],
    ['abc', ['ＡＢＣ']],
    ['is:open', ['資料']],
    ['旅行 資料', ['資料']],
  ])('%s', (q, expected) => expect(hits(q)).toEqual(expected))

  it('一致した行の祖先も表示する', () => {
    expect(filterOutline(root, parseQuery('宿')!).shown).toContain(id(root, '旅行 #旅行'))
  })
})

describe('リンクなどの読み取り', () => {
  const types = (s: string) => tokenize(s).map((t) => [t.type, t.label])
  it('日本語の文中のURLを、句読点や括弧の手前で区切る', () => {
    expect(types('見て（https://a.example/x）。')).toEqual([
      ['text', '見て（'], ['link', 'https://a.example/x'], ['text', '）。'],
    ])
    expect(types('https://a.example/x_(y).')).toEqual([['link', 'https://a.example/x_(y)'], ['text', '.']])
  })
  it('コードの中は解釈せず、別名付きリンクも読む', () => {
    expect(types('`#a` [[tasks/b|別名]] c#d')).toEqual([
      ['code', '#a'], ['text', ' '], ['wiki', '別名'], ['text', ' c#d'],
    ])
  })
  it('元の文字列での位置を持つ', () => {
    const s = 'a **b** [c](https://x.example) #d'
    for (const t of tokenize(s)) expect(s.slice(t.labelStart, t.labelStart + t.label.length)).toBe(t.label)
  })
})
