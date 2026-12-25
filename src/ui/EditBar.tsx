import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'

interface Action {
  name: string
  icon: string
  can: boolean
  run: () => void
}

/**
 * 編集中に画面の下へ出す操作バー。Tabのないスマホのキーボードのためのもので、
 * 指で操作する端末にだけCSSで表示する。targetが変わるたびに、編集中の行が隠れていないか確かめる。
 */
export function EditBar({ actions, target }: { actions: Action[]; target: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const lift = useRef(0)

  // iOSでは画面キーボードが出てもページの大きさが変わらないので、見えている範囲の下端に自分で合わせる
  const place = () => {
    const bar = ref.current
    if (!bar?.offsetHeight) return
    const view = window.visualViewport
    if (view) {
      const bottom = bar.getBoundingClientRect().bottom + lift.current
      lift.current = Math.max(0, Math.round(bottom - view.offsetTop - view.height))
      bar.style.transform = `translateY(${-lift.current}px)`
    }
    const hidden = `${lift.current + bar.offsetHeight}px`
    document.documentElement.style.setProperty('--edit-bar', hidden)
  }

  const reveal = () => {
    const bar = ref.current
    const ta = document.activeElement
    if (!bar?.offsetHeight || !(ta instanceof HTMLTextAreaElement)) return
    const row = ta.getBoundingClientRect()
    const over = row.bottom + 8 - bar.getBoundingClientRect().top
    // 長い項目では、行の先頭が画面の上に消えない範囲で動かす
    const room = row.top - (window.visualViewport?.offsetTop ?? 0)
    if (over > 0 && room > 0) window.scrollBy(0, Math.min(over, room))
  }

  useLayoutEffect(() => {
    const view = window.visualViewport
    const onResize = () => {
      place()
      reveal()
    }
    place()
    view?.addEventListener('resize', onResize)
    view?.addEventListener('scroll', place)
    return () => {
      view?.removeEventListener('resize', onResize)
      view?.removeEventListener('scroll', place)
      document.documentElement.style.removeProperty('--edit-bar')
    }
  }, [])
  useEffect(reveal, [target])

  return (
    // 押してもtextareaからフォーカスを移さない。移すとキーボードが閉じてしまう
    <div class="edit-bar" role="toolbar" aria-label="項目の操作" ref={ref} onMouseDown={(e) => e.preventDefault()}>
      {actions.map((a) => (
        // disabledにするとmousedownが届かず、フォーカスが外れる
        <button
          key={a.name}
          type="button"
          tabIndex={-1}
          aria-label={a.name}
          aria-disabled={!a.can}
          onClick={() => a.can && a.run()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={a.icon} /></svg>
        </button>
      ))}
    </div>
  )
}
