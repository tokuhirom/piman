import { timestamp } from './dates'
import { parseDoc, setMeta, titleOf, toFileName, type Doc } from './doc'
import { createNode, type OutlineNode } from './outline'
import type { Status } from './tasks'

/** 題名から、まだ使われていないパスを作る */
export function freePath(dir: string, title: string, paths: Iterable<string>, except?: string): string {
  const taken = new Set([...paths].map((p) => p.toLowerCase()))
  if (except) taken.delete(except.toLowerCase())
  const name = toFileName(title)
  let path = `${dir}/${name}.md`
  // 大文字と小文字を区別しないファイルシステムでも衝突しないようにする
  for (let i = 2; taken.has(path.toLowerCase()); i++) path = `${dir}/${name} (${i}).md`
  return path
}

function newDoc(path: string, title: string, children: OutlineNode[], meta: [string, string][]): Doc {
  // ファイル名に入りきらない長さの題名は、本文に全文を残す
  const full = titleOf(path).includes('…') && !title.includes('…')
  const doc = parseDoc(path, '')
  doc.root.children = full ? [createNode(title), ...children] : children
  for (const [k, v] of meta) doc.meta = setMeta(doc.meta, k, v)
  return doc
}

export function newTask(
  path: string,
  title: string,
  init: { status?: Status; children?: OutlineNode[] } = {},
): Doc {
  const now = timestamp()
  const id = `${now.slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 8)}`
  return newDoc(path, title, init.children ?? [], [
    ['task_id', id],
    ['status', init.status ?? 'icebox'],
    ['created', now],
    ['modified', now],
  ])
}

export function newNote(path: string, title: string): Doc {
  const now = timestamp()
  return newDoc(path, title, [], [['created', now], ['modified', now]])
}
