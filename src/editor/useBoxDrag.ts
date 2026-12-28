import { useRef, useState, type Dispatch, type PointerEvent } from 'react'
import { placedBox, type BoxPlace, type BoxRef } from '../model/box'
import { getLayout, type PlacedBox } from '../model/layout'
import { roomBelow, type Action, type EditorState } from '../state/editor'

/** move: 移動、chars・lines・both: 大きさの変更 */
export type BoxHandle = 'move' | 'chars' | 'lines' | 'both'
type Shape = BoxPlace & { lines: number; chars: number }
interface Drag { at: BoxRef; kind: BoxHandle; from: PlacedBox; grab: { line: number; slot: number }; now: Shape }

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), v))

/** 本文を入れる枠を、ドラッグで動かす・大きさを変える。離すまで文書は変えず、行き先だけを表示する */
export function useBoxDrag(s: EditorState, dispatch: Dispatch<Action>) {
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<Shape | null>(null)
  const { frames } = getLayout(s.doc)

  /** 段の中の行と桁（小数） */
  const locate = (e: PointerEvent, frame: number) => {
    const r = document.querySelector(`[data-area="${frame}"]`)!.getBoundingClientRect()
    const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
    const { capacity, chars } = frames[frame]
    return s.doc.settings.writingMode === 'vertical' ? { line: (1 - x) * capacity, slot: y * chars } : { line: y * capacity, slot: x * chars }
  }

  const down = (e: PointerEvent, at: BoxRef, kind: BoxHandle) => {
    const from = placedBox(s.doc, at)
    if (!from) return
    const c = locate(e, from.frame)
    const { frame, local, slot, lines, chars } = from
    drag.current = { at, kind, from, grab: { line: c.line - local, slot: c.slot - slot }, now: { frame, local, slot, lines, chars } }
  }

  /** over: ポインターに最も近い段 */
  const move = (e: PointerEvent, over: number) => {
    const d = drag.current
    if (!d) return
    const { from, kind, grab } = d
    const now: Shape = { frame: from.frame, local: from.local, slot: from.slot, lines: from.lines, chars: from.chars }
    if (kind === 'move') {
      const c = locate(e, over)
      const f = frames[over]
      now.frame = over
      now.local = clamp(Math.round(c.line - grab.line), 0, f.capacity - from.lines)
      now.slot = clamp(Math.round(c.slot - grab.slot), 0, f.chars - from.chars)
    } else {
      const c = locate(e, from.frame)
      if (kind !== 'chars') now.lines = clamp(Math.round(c.line - from.local), 1 + from.pad, roomBelow(s.doc, from))
      if (kind !== 'lines') now.chars = clamp(Math.round(c.slot - from.slot), 1 + from.pad, frames[from.frame].chars - from.slot)
    }
    d.now = now
    const same = (Object.keys(now) as (keyof Shape)[]).every((k) => now[k] === from[k])
    setPreview(same ? null : now)
  }

  const up = (e: PointerEvent) => {
    const d = drag.current
    drag.current = null
    setPreview(null)
    if (!d || !preview || e.type === 'pointercancel') return
    const { frame, local, slot, lines, chars } = d.now
    if (d.kind === 'move') dispatch({ type: 'moveBox', to: { frame, local, slot } })
    else dispatch({ type: 'editBox', patch: { slot, lines: lines - d.from.pad, chars: chars - d.from.pad } })
  }

  return { down, move, up, active: () => drag.current !== null, preview }
}
