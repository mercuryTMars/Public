import { Check } from 'lucide-react'
import type { Command } from '../commands/commands'

/** null は区切り線 */
export type MenuItems = (Command | null)[]

/** 矢印キーで次に選べる項目。無ければ -1 */
export function stepItem(items: MenuItems, cursor: number, d: 1 | -1): number {
  let i = cursor < 0 && d < 0 ? 0 : cursor
  for (let n = 0; n < items.length; n++) {
    i = (i + d + items.length) % items.length
    const it = items[i]
    if (it && it.enabled !== false) return i
  }
  return -1
}

interface Props { items: MenuItems; cursor: number; setCursor: (i: number) => void; onPick: (c: Command) => void }

export function MenuList({ items, cursor, setCursor, onPick }: Props) {
  return items.map((it, j) => it ? (
    <button key={j} role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.checked} disabled={it.enabled === false} tabIndex={-1}
      className={`flex w-full items-center gap-2 px-2 py-1 text-left text-stone-900 disabled:text-stone-400 ${cursor === j ? 'bg-sky-700 text-white' : ''}`}
      onMouseDown={(e) => e.preventDefault()} onPointerEnter={() => setCursor(it.enabled === false ? -1 : j)}
      onClick={() => onPick(it)}>
      <span className="w-4">{it.checked && <Check size={14} />}</span>
      <span className="flex-1 whitespace-nowrap">{it.label}</span>
      <span className="pl-6 text-xs opacity-70">{it.keys}</span>
    </button>
  ) : <hr key={j} className="my-1 border-stone-300" />)
}
