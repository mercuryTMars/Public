import { replaceParagraph } from './edit'
import { cellAt, getLayout, lineEndUnit } from './layout'
import {
  EMPTY_CELL, hasBorders, NO_BORDERS, SIDES,
  type Borders, type JDoc, type LineStyle, type Side, type WritingMode,
} from './types'

/**
 * 用紙上の辺。x, y は左上を原点とするマス単位の座標。
 * h: (x, y)-(x+1, y) の横線、v: (x, y)-(x, y+1) の縦線
 */
export interface Edge {
  dir: 'h' | 'v'
  x: number
  y: number
}

/** 用紙上のマスの列数・行数 */
export const gridSize = ({ settings: s }: JDoc) =>
  s.writingMode === 'vertical'
    ? { cols: s.linesPerPage, rows: s.charsPerLine }
    : { cols: s.charsPerLine, rows: s.linesPerPage }

/** 用紙上のマス → ページ内の行と桁 */
export const gridToSlot = (doc: JDoc, x: number, y: number) =>
  doc.settings.writingMode === 'vertical'
    ? { line: doc.settings.linesPerPage - 1 - x, slot: y }
    : { line: y, slot: x }

/** ページ内の行と桁 → 用紙上のマス */
export const slotToGrid = (doc: JDoc, line: number, slot: number) =>
  doc.settings.writingMode === 'vertical'
    ? { x: doc.settings.linesPerPage - 1 - line, y: slot }
    : { x: slot, y: line }

export const edgeOfSide = (x: number, y: number, side: Side): Edge => ({
  dir: side === 'top' || side === 'bottom' ? 'h' : 'v',
  x: side === 'right' ? x + 1 : x,
  y: side === 'bottom' ? y + 1 : y,
})

/** マスが無い場所（段落の後ろや文書の末尾より下）に空マスを補う */
function ensureCell(doc: JDoc, line: number, slot: number): JDoc {
  const missing = line + 1 - getLayout(doc).lines.length
  if (missing > 0) {
    const extra = Array.from({ length: missing }, () => ({ cells: [] }))
    doc = { ...doc, paragraphs: [...doc.paragraphs, ...extra] }
  }
  if (cellAt(doc, line, slot)) return doc
  const l = getLayout(doc).lines[line]
  const used = Math.ceil(lineEndUnit(doc, l) / 2)
  // 折り返しの途中（禁則の追い出しでできた空き）では行末まで埋め、後ろの文字を動かさない
  const count = (l.isLast ? slot + 1 : doc.settings.charsPerLine) - used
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
export function setEdge(doc: JDoc, page: number, edge: Edge, style: LineStyle | null): JDoc {
  const { cols, rows } = gridSize(doc)
  const { dir, x, y } = edge
  const candidates: { x: number; y: number; side: Side }[] = (
    dir === 'h'
      ? [{ x, y, side: 'top' as Side }, { x, y: y - 1, side: 'bottom' as Side }]
      : [{ x, y, side: 'left' as Side }, { x: x - 1, y, side: 'right' as Side }]
  ).filter((c) => c.x >= 0 && c.y >= 0 && c.x < cols && c.y < rows)
  if (!candidates.length) return doc

  const located = candidates.map((c) => {
    const s = gridToSlot(doc, c.x, c.y)
    const line = page * doc.settings.linesPerPage + s.line
    const at = cellAt(doc, line, s.slot)
    const rank = at ? (doc.paragraphs[at.p].cells[at.o].char ? 2 : 1) : 0
    return { ...c, line, slot: s.slot, rank }
  })
  // 文字のある側のマスに持たせ、文字と一緒に動くようにする
  const owner = located.reduce((a, b) => (b.rank > a.rank ? b : a))
  if (style) doc = ensureCell(doc, owner.line, owner.slot)
  for (const c of located) doc = updateSide(doc, c.line, c.slot, c.side, c === owner ? style : null)
  return doc
}

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** 長方形の外枠または格子に一括で引く・消す */
export function setRect(doc: JDoc, page: number, r: Rect, style: LineStyle | null, inner: boolean): JDoc {
  for (let y = r.y0; y <= r.y1; y++)
    for (let x = r.x0; x < r.x1; x++)
      if (inner || y === r.y0 || y === r.y1) doc = setEdge(doc, page, { dir: 'h', x, y }, style)
  for (let x = r.x0; x <= r.x1; x++)
    for (let y = r.y0; y < r.y1; y++)
      if (inner || x === r.x0 || x === r.x1) doc = setEdge(doc, page, { dir: 'v', x, y }, style)
  return doc
}

const STRENGTH: Record<LineStyle, number> = { dashed: 1, solid: 2, double: 3, thick: 4 }

/** ページ内の罫線を、用紙上の辺として重複なく集める */
export function collectEdges(doc: JDoc, page: number): { edge: Edge; style: LineStyle }[] {
  const { linesPerPage } = doc.settings
  const { lines } = getLayout(doc)
  const found = new Map<string, { edge: Edge; style: LineStyle }>()
  for (let i = 0; i < linesPerPage; i++) {
    const line = lines[page * linesPerPage + i]
    if (!line) break
    const { cells } = doc.paragraphs[line.p]
    for (let o = line.start; o < line.end; o++) {
      if (!hasBorders(cells[o])) continue
      const g = slotToGrid(doc, i, line.cols[o] >> 1)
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
        ? { cells: par.cells.map((c) => (hasBorders(c) ? { ...c, borders: rotate(c.borders, mode) } : c)) }
        : par,
    ),
  }
}
