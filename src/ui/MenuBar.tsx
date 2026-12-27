import { useEffect, useRef, useState } from 'react'
import type { Menu } from '../commands/commands'
import { MenuList, stepItem } from './MenuList'

interface Props {
  menus: Menu[]
  open: number | null
  setOpen: (i: number | null) => void
  onClose: () => void
  title: string
}

export function MenuBar({ menus, open, setOpen, onClose, title }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(-1)

  useEffect(() => {
    setCursor(-1)
    if (open === null) return
    root.current?.focus()
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(null)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open, setOpen])

  const close = () => { setOpen(null); onClose() }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (open === null || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    e.stopPropagation()
    const { items } = menus[open]
    if (e.key === 'ArrowDown') setCursor(stepItem(items, cursor, 1))
    else if (e.key === 'ArrowUp') setCursor(stepItem(items, cursor, -1))
    else if (e.key === 'ArrowRight') setOpen((open + 1) % menus.length)
    else if (e.key === 'ArrowLeft') setOpen((open + menus.length - 1) % menus.length)
    else if (e.key === 'Escape') close()
    else if (e.key === 'Enter' && items[cursor]) { close(); items[cursor]!.run() }
  }

  return (
    <div ref={root} tabIndex={-1} role="menubar" onKeyDown={onKeyDown}
      className="no-print flex items-center border-b border-stone-300 bg-stone-100 px-1 text-sm outline-none select-none">
      {menus.map((m, i) => (
        <div key={m.key} className="relative">
          <button role="menuitem" aria-haspopup="menu" aria-expanded={open === i} tabIndex={-1}
            className={`px-2.5 py-1 ${open === i ? 'bg-sky-700 text-white' : 'hover:bg-stone-200'}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (open === i ? close() : setOpen(i))}
            onPointerEnter={() => open !== null && open !== i && setOpen(i)}>
            {m.title}(<span className="underline">{m.key}</span>)
          </button>
          {open === i && (
            <div role="menu" className="absolute top-full left-0 z-50 min-w-60 border border-stone-400 bg-stone-50 py-1 shadow-lg">
              <MenuList items={m.items} cursor={cursor} setCursor={setCursor} onPick={(c) => { close(); c.run() }} />
            </div>
          )}
        </div>
      ))}
      <span className="ml-auto truncate px-3 text-xs text-stone-600" data-title>{title}</span>
    </div>
  )
}
