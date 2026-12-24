/** クリックした位置を、ノードの元の文字列での位置に直す。分からなければ末尾（-1） */
export function offsetFromPoint(x: number, y: number): number {
  let node: Node | null = null
  let offset = 0
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y)
    if (p) [node, offset] = [p.offsetNode, p.offset]
  } else {
    const r = document.caretRangeFromPoint?.(x, y)
    if (r) [node, offset] = [r.startContainer, r.startOffset]
  }
  if (node?.nodeType !== Node.TEXT_NODE) return -1
  const start = node.parentElement?.closest<HTMLElement>('[data-start]')?.dataset.start
  return start === undefined ? -1 : Number(start) + offset
}

/** textareaと重ねた写しを使い、折り返しも含めてカーソルが最初／最後の行にあるか調べる */
export function caretEdges(ta: HTMLTextAreaElement, mirror: HTMLElement) {
  const text = mirror.firstChild
  if (!text || !ta.value) return { first: true, last: true }
  const range = document.createRange()
  const rectAt = (i: number) => {
    range.setStart(text, i)
    range.setEnd(text, Math.min(i + 1, text.textContent!.length))
    return range.getClientRects()[0] ?? range.getBoundingClientRect()
  }
  const caret = rectAt(ta.selectionStart).top
  const half = rectAt(0).height / 2
  return {
    first: caret - rectAt(0).top < half,
    last: rectAt(ta.value.length).top - caret < half,
  }
}
