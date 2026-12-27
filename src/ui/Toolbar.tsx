import type { Command, Commands } from '../commands/commands'

export function Toolbar({ c }: { c: Commands }) {
  const groups: Command[][] = [
    [c.new, c.open, c.save, c.print], [c.undo, c.redo], [c.cut, c.copy, c.paste], [c.direction, c.grid, c.settings],
  ]
  return (
    <div role="toolbar" aria-label="標準ツールバー" className="no-print flex flex-wrap items-center border-b border-stone-400 bg-stone-200 px-1 py-0.5 select-none">
      {groups.map((g, i) => (
        <div key={i} className="mr-1 flex border-r border-stone-400 pr-1 last:border-0">
          {g.map((it) => {
            const Icon = it.icon!
            return (
              <button key={it.label} className={`tool ${it.checked ? 'tool-on' : ''}`} disabled={it.enabled === false} aria-pressed={it.checked}
                title={it.keys ? `${it.label}（${it.keys}）` : it.label} onMouseDown={(e) => e.preventDefault()} onClick={it.run}>
                <Icon size={16} strokeWidth={1.75} />{it.short}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}
