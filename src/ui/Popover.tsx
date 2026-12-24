import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'

interface Props {
  x: number
  y: number
  onClose: () => void
  label: string
  children: ComponentChildren
}

/** 画面からはみ出さない位置に出す小さな面。外を押すかEscで閉じる */
export function Popover({ x, y, onClose, label, children }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`
    el.querySelector<HTMLElement>('button, input')?.focus()
  }, [x, y])
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [])
  return (
    <div
      class="popover"
      role="dialog"
      aria-label={label}
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        e.stopPropagation()
      }}
    >
      {children}
    </div>
  )
}
