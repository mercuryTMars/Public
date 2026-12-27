import { replaceParagraph } from './edit'
import { cellAt, getLayout, lineEndUnit, lineIn } from './layout'
import {
  EMPTY_CELL, hasBorders, NO_BORDERS, SIDES,
  type Borders, type JDoc, type LineStyle, type Side, type WritingMode,
} from './types'

/**
 * 枠の中の辺。x, y は枠の左上を原点とするマス単位の座標。
 * h: (x, y)-(x+1, y) の横線、v: (x, y)-(x, y+1) の縦線
 */
export interface Edge {
  dir: 'h' | 'v'
  x: number
  y: number
}

/** 枠のマスの列数・行数 */
export const gridSize = (doc: JDoc, frame: number) => {
  const { capacity, chars } = getLayout(doc).frames[frame]
  return doc.settings.writingMode === 'vertical' ? { cols: capacity, rows: chars } : { cols: chars, rows: capacity }
}

/** 枠の中のマス → 行と桁 */
export const gridToSlot = (doc: JDoc, frame: number, x: number, y: number) =>
  doc.settings.writingMode === 'vertical'
    ? { line: getLayout(doc).frames[frame].capacity - 1 - x, slot: y }
    : { line: y, slot: x }

/** 行と桁 → 枠の中のマス */
export const slotToGrid = (doc: JDoc, frame: number, line: number, slot: number) =>
  doc.settings.writingMode === 'vertical'
    ? { x: getLayout(doc).frames[frame].capacity - 1 - line, y: slot }
    : { x: slot, y: line }

export const edgeOfSide = (x: number, y: number, side: Side): Edge => ({
  dir: side === 'top' || side === 'bottom' ? 'h' : 'v',
  x: side === 'right' ? x + 1 : x,
  y: side === 'bottom' ? y + 1 : y,
})

/** 行が無い場所に空段落を補う。段抜きの前などでは、その手前に補う */
function ensureLine(doc: JDoc, frame: number, local: number): JDoc {
  const { frames, lines } = getLayout(doc)
  const target = frames[frame]
  if (local < target.count) return doc
  let missing = local + 1 - target.count
  for (let i = frame; frames[i].count === 0; i--) missing += frames[i - 1].capacity - frames[i - 1].count
  const p = lines[target.first + target.count - 1].p
  const extra = Array.from({ length: missing }, () => ({ cells: [] }))
  return { ...doc, paragraphs: [...doc.paragraphs.slice(0, p + 1), ...extra, ...doc.paragraphs.slice(p + 1)] }
}

/** マスが無い場所（段落の後ろや文書の末尾より下）に空マスを補う */
function ensureCell(doc: JDoc, frame: number, local: number, slot: number): JDoc {
  doc = ensureLine(doc, frame, local)
  const line = lineIn(doc, frame, local)
  if (cellAt(doc, line, slot)) return doc
  const l = getLayout(doc).lines[line]
  const used = Math.ceil(lineEndUnit(doc, l) / 2)
  // 折り返しの途中（禁則の追い出しでできた空き）では行末まで埋め、後ろの文字を動かさない
  const count = (l.isLast ? slot + 1 : getLayout(doc).frames[frame].chars) - used
  const cells = [...doc.paragraphs[l.p].cells]
  cells.splice(l.end, 0, ...Array.from({ length: count }, () => EMPTY_CELL))
  return replaceParagraph(doc, l.p, { cells })
}

function updateSide(doc: JDoc, line: number, slot: number, side: Side, style: LineStyle | null): JDoc {
  const at = cellAt(doc, line, slot)
  if (!at) return doc
  const { cells } = doc.paragraphs[at.p]
  const next = [...cells]
  let changed = false
  // 半角2文字のマスでは、先頭の文字だけが罫線を持つ
  const second = cells[at.o + 1]
  const inSlot = second && getLayout(doc).lines[line].end > at.o + 1 &&
    getLayout(doc).lines[line].cols[at.o + 1] >> 1 === slot ? 2 : 1
  for (let i = 0; i < inSlot; i++) {
    const c = cells[at.o + i]
    const value = i === 0 ? style : null
    if (c.borders[side] === value) continue
    next[at.o + i] = { ...c, borders: { ...c.borders, [side]: value } }
    changed = true
  }
  return changed ? replaceParagraph(doc, at.p, { cells: next }) : doc
}

/**
 * 辺に罫線を引く（style: null で消す）。
 * 1本の線は隣り合う2マスのうち片方だけが持つ。文字が動いたときに線が二重にならないため。
 */
export function setEdge(doc: JDoc, frame: number, edge: Edge, style: LineStyle | null): JDoc {
  const { cols, rows } = gridSize(doc, frame)
  const { dir, x, y } = edge
  const candidates: { x: number; y: number; side: Side }[] = (
    dir === 'h'
      ? [{ x, y, side: 'top' as Side }, { x, y: y - 1, side: 'bottom' as Side }]
      : [{ x, y, side: 'left' as Side }, { x: x - 1, y, side: 'right' as Side }]
  ).filter((c) => c.x >= 0 && c.y >= 0 && c.x < cols && c.y < rows)
  if (!candidates.length) return doc

  const located = candidates.map((c) => {
    const s = gridToSlot(doc, frame, c.x, c.y)
    const line = lineIn(doc, frame, s.line)
    const at = cellAt(doc, line, s.slot)
    const rank = at ? (doc.paragraphs[at.p].cells[at.o].char ? 2 : 1) : 0
    return { ...c, local: s.line, slot: s.slot, rank }
  })
  // 文字のある側のマスに持たせ、文字と一緒に動くようにする
  const owner = located.reduce((a, b) => (b.rank > a.rank ? b : a))
  if (style) doc = ensureCell(doc, frame, owner.local, owner.slot)
  for (const c of located) doc = updateSide(doc, lineIn(doc, frame, c.local), c.slot, c.side, c === owner ? style : null)
  return doc
}

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** 長方形の外枠または格子に一括で引く・消す */
export function setRect(doc: JDoc, frame: number, r: Rect, style: LineStyle | null, inner: boolean): JDoc {
  for (let y = r.y0; y <= r.y1; y++)
    for (let x = r.x0; x < r.x1; x++)
      if (inner || y === r.y0 || y === r.y1) doc = setEdge(doc, frame, { dir: 'h', x, y }, style)
  for (let x = r.x0; x <= r.x1; x++)
    for (let y = r.y0; y < r.y1; y++)
      if (inner || x === r.x0 || x === r.x1) doc = setEdge(doc, frame, { dir: 'v', x, y }, style)
  return doc
}

const STRENGTH: Record<LineStyle, number> = { dashed: 1, solid: 2, double: 3, thick: 4 }

/** 枠の中の罫線を、辺として重複なく集める */
export function collectEdges(doc: JDoc, frame: number): { edge: Edge; style: LineStyle }[] {
  const { lines, frames } = getLayout(doc)
  const { first, count } = frames[frame]
  const found = new Map<string, { edge: Edge; style: LineStyle }>()
  for (let i = 0; i < count; i++) {
    const line = lines[first + i]
    const { cells } = doc.paragraphs[line.p]
    for (let o = line.start; o < line.end; o++) {
      if (!hasBorders(cells[o])) continue
      const g = slotToGrid(doc, frame, i, line.cols[o] >> 1)
      for (const side of SIDES) {
        const style = cells[o].borders[side]
        if (!style) continue
        const edge = edgeOfSide(g.x, g.y, side)
        const key = `${edge.dir}${edge.x},${edge.y}`
        const old = found.get(key)
        if (!old || STRENGTH[style] > STRENGTH[old.style]) found.set(key, { edge, style })
      }
    }
  }
  return [...found.values()]
}

/** 一直線に続く同じ線種の辺を1本にまとめる（継ぎ目の濁りや破線の途切れを防ぐ） */
export function mergeEdges(edges: { edge: Edge; style: LineStyle }[]): (Edge & { length: number; style: LineStyle })[] {
  const key = ({ dir, x, y }: Edge, style: LineStyle) => `${style}${dir}${x},${y}`
  const all = new Set(edges.map((e) => key(e.edge, e.style)))
  const at = ({ dir, x, y }: Edge, n: number): Edge => (dir === 'h' ? { dir, x: x + n, y } : { dir, x, y: y + n })
  return edges.filter((e) => !all.has(key(at(e.edge, -1), e.style))).map(({ edge, style }) => {
    let length = 1
    while (all.has(key(at(edge, length), style))) length++
    return { ...edge, length, style }
  })
}

const rotate = (b: Borders, to: WritingMode): Borders =>
  b === NO_BORDERS ? b
    : to === 'vertical'
      ? { top: b.left, right: b.top, bottom: b.right, left: b.bottom }
      : { left: b.top, top: b.right, right: b.bottom, bottom: b.left }

/** 縦書き/横書きの切替。文字に対する罫線の位置関係を保つ */
export function setWritingMode(doc: JDoc, mode: WritingMode): JDoc {
  if (doc.settings.writingMode === mode) return doc
  return {
    ...doc,
    settings: { ...doc.settings, writingMode: mode },
    paragraphs: doc.paragraphs.map((par) =>
      par.cells.some(hasBorders)
        ? { ...par, cells: par.cells.map((c) => (hasBorders(c) ? { ...c, borders: rotate(c.borders, mode) } : c)) }
        : par,
    ),
  }
}
