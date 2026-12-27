import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MenuList, stepItem, type MenuItems } from './MenuList'

interface Props { x: number; y: number; items: MenuItems; onClose: () => void }

export function ContextMenu({ x, y, items, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(-1)
  const [at, setAt] = useState({ left: x, top: y })

  // 画面の端では内側に収める
  useLayoutEffect(() => {
    const { width, height } = root.current!.getBoundingClientRect()
    setAt({ left: Math.max(0, Math.min(x, innerWidth - width - 4)), top: Math.max(0, Math.min(y, innerHeight - height - 4)) })
    root.current!.focus()
  }, [x, y])

  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) close.current() }
    const leave = () => close.current()
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('wheel', outside, true)
    window.addEventListener('blur', leave)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('wheel', outside, true)
      window.removeEventListener('blur', leave)
    }
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'ArrowDown') setCursor(stepItem(items, cursor, 1))
    else if (e.key === 'ArrowUp') setCursor(stepItem(items, cursor, -1))
    else if (e.key === 'Escape') onClose()
    else if (e.key === 'Enter' && items[cursor]) { onClose(); items[cursor]!.run() }
  }

  return (
    <div ref={root} role="menu" aria-label="編集メニュー" tabIndex={-1} style={at} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}
      className="no-print fixed z-50 min-w-52 border border-stone-400 bg-stone-50 py-1 text-sm shadow-lg outline-none select-none">
      <MenuList items={items} cursor={cursor} setCursor={setCursor} onPick={(c) => { onClose(); c.run() }} />
    </div>
  )
}
