import { today } from '../core/dates'
import { find, patch } from '../core/outline'
import { useWorkspace } from './context'
import type { OutlinerController } from './Outliner'
import { Popover } from './Popover'

interface Props {
  ctl: OutlinerController
  id: string
  x: number
  y: number
  onClose: () => void
}

export function NodeMenu({ ctl, id, x, y, onClose }: Props) {
  const ws = useWorkspace()
  const node = find(ctl.root, id)
  if (!node) return null
  const base = ctl.isBase(id)
  const run = (fn: () => void) => () => {
    onClose()
    fn()
  }
  const copy = (text: string, message: string) =>
    navigator.clipboard.writeText(text).then(
      () => ws.notify(message),
      () => ws.notify('クリップボードに書き込めませんでした。'),
    )
  const setDate = (date: string) => {
    const text = node.text.replace(/(^|\s)@\d{4}-\d{2}-\d{2}(?!\d)/, '').trimEnd()
    ws.edit(ctl.path, { root: patch(ctl.root, id, { text: `${text} @${date}`.trimStart() }) })
  }
  return (
    <Popover x={x} y={y} onClose={onClose} label="項目の操作">
      {!base && ctl.props.onZoom && (
        <button type="button" onClick={run(() => ctl.props.onZoom!(id))}>拡大して表示</button>
      )}
      {!base && (
        <>
          <button type="button" onClick={run(() => ctl.cycleCheck(id))}>
            {node.checked === null ? 'チェックボックスを付ける' : node.checked ? 'チェックボックスを外す' : '完了にする'}
          </button>
          <button type="button" onClick={run(() => ctl.toTask(id))} disabled={!node.text.trim()}>
            タスクにする
          </button>
        </>
      )}
      <label class="menu-date">
        日付を付ける
        <input
          type="date"
          onChange={(e) => {
            const { value } = e.currentTarget
            if (value >= '1900') run(() => setDate(value))()
          }}
        />
        <button type="button" onClick={run(() => setDate(today()))}>今日</button>
      </label>
      <hr />
      <button type="button" onClick={run(() => void copy(ctl.linkTo(id), 'リンクをコピーしました。'))}>
        この項目へのリンクをコピー
      </button>
      <button
        type="button"
        onClick={run(() => void copy(ctl.markdownOf([id]), 'Markdownをコピーしました。'))}
      >
        Markdownをコピー
      </button>
      {!base && (
        <>
          <hr />
          <button type="button" onClick={run(() => ctl.move(id, -1))}>上へ移動</button>
          <button type="button" onClick={run(() => ctl.move(id, 1))}>下へ移動</button>
          <button type="button" class="danger" onClick={run(() => ctl.removeNodes([id]))}>
            削除
          </button>
        </>
      )}
    </Popover>
  )
}
