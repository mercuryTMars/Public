import { useRef, useState, type Dispatch, type PointerEvent } from 'react'
import type { Rect } from '../model/borders'
import type { Action, EditorState } from '../state/editor'
import type { Geometry } from './geometry'

/** 格子点を渡り歩く際のしきい値（マス単位）。0.5 より大きくして手ぶれで曲がるのを防ぐ */
const STEP = 0.62

interface Drag { page: number; vx: number; vy: number; fx: number; fy: number; moved: boolean }

export function useBorderDrag(s: EditorState, dispatch: Dispatch<Action>, g: Geometry) {
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<{ page: number; rect: Rect } | null>(null)

  /** 用紙上のマス単位の座標 */
  const locate = (e: { clientX: number; clientY: number }, page: number) => {
    const r = document.querySelector(`[data-area="${page}"]`)!.getBoundingClientRect()
    return { fx: ((e.clientX - r.left) / r.width) * g.cols, fy: ((e.clientY - r.top) / r.height) * g.rows }
  }
  const snap = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)))
  const style = s.tool === 'eraser' ? null : s.lineStyle

  const down = (e: PointerEvent, page: number) => {
    const { fx, fy } = locate(e, page)
    drag.current = { page, fx, fy, vx: snap(fx, g.cols), vy: snap(fy, g.rows), moved: false }
    if (s.tool !== 'box') dispatch({ type: 'strokeStart' })
  }

  const boxRect = (d: Drag, fx: number, fy: number): Rect => {
    const x = snap(fx, g.cols)
    const y = snap(fy, g.rows)
    return { x0: Math.min(d.vx, x), y0: Math.min(d.vy, y), x1: Math.max(d.vx, x), y1: Math.max(d.vy, y) }
  }

  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const { fx, fy } = locate(e, d.page)
    if (s.tool === 'box') return setPreview({ page: d.page, rect: boxRect(d, fx, fy) })
    // 格子点を1つずつ進めるので、速く動かしても線が途切れない
    const tx = Math.max(0, Math.min(g.cols, fx))
    const ty = Math.max(0, Math.min(g.rows, fy))
    for (;;) {
      const dx = tx - d.vx
      const dy = ty - d.vy
      if (Math.max(Math.abs(dx), Math.abs(dy)) < STEP) break
      d.moved = true
      if (Math.abs(dx) >= Math.abs(dy)) {
        const nx = d.vx + Math.sign(dx)
        dispatch({ type: 'edge', page: d.page, style, edge: { dir: 'h', x: Math.min(d.vx, nx), y: d.vy } })
        d.vx = nx
      } else {
        const ny = d.vy + Math.sign(dy)
        dispatch({ type: 'edge', page: d.page, style, edge: { dir: 'v', x: d.vx, y: Math.min(d.vy, ny) } })
        d.vy = ny
      }
    }
  }

  const up = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setPreview(null)
    if (s.tool === 'box') {
      const { fx, fy } = locate(e, d.page)
      const rect = boxRect(d, fx, fy)
      if (e.type !== 'pointercancel' && (rect.x0 !== rect.x1 || rect.y0 !== rect.y1))
        dispatch({ type: 'rect', page: d.page, rect, style, inner: false })
      return
    }
    // 動かさずにクリックしたときは、最も近い辺を1本だけ引く
    if (!d.moved && d.fx >= 0 && d.fy >= 0 && d.fx < g.cols && d.fy < g.rows) {
      const x = Math.floor(d.fx)
      const y = Math.floor(d.fy)
      const dh = Math.abs(d.fy - Math.round(d.fy)) * g.ch
      const dv = Math.abs(d.fx - Math.round(d.fx)) * g.cw
      const edge = dh <= dv ? { dir: 'h' as const, x, y: Math.round(d.fy) } : { dir: 'v' as const, x: Math.round(d.fx), y }
      dispatch({ type: 'edge', page: d.page, style, edge })
    }
    dispatch({ type: 'strokeEnd' })
  }

  return { down, move, up, active: () => drag.current !== null, preview }
}
