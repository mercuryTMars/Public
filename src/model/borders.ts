import { replaceParagraph } from './edit'
import { cellAt, getLayout, inBox, lineIn, restSlots, type VisualLine } from './layout'
import {
  EMPTY_CELL, hasBorders, NO_BORDERS, SIDES,
  type Borders, type JDoc, type LineStyle, type Paragraph, type Side, type WritingMode,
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
export function ensureLine(doc: JDoc, frame: number, local: number): JDoc {
  const { frames, lines, boxes } = getLayout(doc)
  const target = frames[frame]
  if (local < target.count) return doc
  const last = lines[target.first + target.n - 1] as VisualLine | undefined
  if (!last) return doc
  if (boxes.some((b) => b.frame === frame || b.frame === last.frame)) {
    // 枠をよける行があると必要な数を先に決められないので、1つずつ補う
    const next = { ...doc, paragraphs: [...doc.paragraphs.slice(0, last.p + 1), { cells: [] }, ...doc.paragraphs.slice(last.p + 1)] }
    const f = getLayout(next).frames[frame]
    return f.count > target.count || f.first > target.first ? ensureLine(next, frame, local) : doc
  }
  let missing = local + 1 - target.count
  for (let i = frame; frames[i].count === 0; i--) missing += frames[i - 1].capacity - frames[i - 1].count
  const { p } = last
  const extra = Array.from({ length: missing }, () => ({ cells: [] }))
  return { ...doc, paragraphs: [...doc.paragraphs.slice(0, p + 1), ...extra, ...doc.paragraphs.slice(p + 1)] }
}

/** マスが無い場所（段落の後ろや文書の末尾より下）に空マスを補う */
function ensureCell(doc: JDoc, frame: number, local: number, slot: number): JDoc {
  doc = ensureLine(doc, frame, local)
  const line = lineIn(doc, frame, local)
  if (line < 0 || cellAt(doc, line, slot)) return doc
  const l = getLayout(doc).lines[line]
  const rest = restSlots(l, getLayout(doc).frames[frame].chars)
  // 折り返しの途中（禁則の追い出しでできた空き）では行末まで埋め、後ろの文字を動かさない
  const count = l.isLast ? rest.filter((at) => at <= slot).length : rest.length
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
  const l = getLayout(doc).lines[line]
  const inSlot = l.end > at.o + 1 && l.slots[at.o + 1] === l.slots[at.o] ? 2 : 1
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

  const { lines, frames } = getLayout(doc)
  const { chars } = frames[frame]
  const located = candidates.map((c) => {
    const s = gridToSlot(doc, frame, c.x, c.y)
    const line = lineIn(doc, frame, s.line)
    const at = cellAt(doc, line, s.slot)
    const cell = at && doc.paragraphs[at.p].cells[at.o]
    const l = lines[line] as VisualLine | undefined
    const big = !!l && ((at ? l.mags[at.o] : l.mag) > 1 || l.rows > 1)
    // 本文を入れる枠の中と、大きい文字の行の端で大きいマスが入らずに余った場所には線を持たせられない
    const spare = inBox(doc, frame, s.line, s.slot) || (l ? !at && !restSlots(l, chars).some((r) => s.slot >= r && s.slot < r + l.mag) : s.line < frames[frame].count)
    // 大きいマスの辺は1本で複数のマスにまたがる。すでに線があれば、残りが消えないようそのまま持たせる
    const rank = spare ? -1 : !cell ? 0 : big && cell.borders[c.side] ? 3 : cell.char ? 2 : 1
    return { ...c, local: s.line, slot: s.slot, rank, at }
  })
  // 大きい文字の内側は通さない
  const [one, two] = located
  if (one.at && two?.at && one.at.p === two.at.p && one.at.o === two.at.o) return doc
  // 文字のある側のマスに持たせ、文字と一緒に動くようにする
  const owner = located.reduce((a, b) => (b.rank > a.rank ? b : a))
  if (owner.rank < 0) return doc
  if (style) {
    const filled = ensureCell(doc, frame, owner.local, owner.slot)
    // 次の段へ続く行の後ろなど、マスを補えない場所には引かない
    if (!cellAt(filled, lineIn(filled, frame, owner.local), owner.slot)) return doc
    doc = filled
  }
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
  const { lines, frames, boxes } = getLayout(doc)
  const { first, n } = frames[frame]
  const found = new Map<string, { edge: Edge; style: LineStyle }>()
  const add = (edge: Edge, style: LineStyle) => {
    const key = `${edge.dir}${edge.x},${edge.y}`
    const old = found.get(key)
    if (!old || STRENGTH[style] > STRENGTH[old.style]) found.set(key, { edge, style })
  }
  for (let i = 0; i < n; i++) {
    const line = lines[first + i]
    const { cells } = doc.paragraphs[line.p]
    for (let o = line.start; o < line.end; o++) {
      if (!hasBorders(cells[o])) continue
      // 文字が使うマスの両端。大きい文字の辺は、外側のマスの辺をつないで作る
      const slot = line.slots[o]
      const a = slotToGrid(doc, frame, line.local, slot)
      const b = slotToGrid(doc, frame, line.local + line.rows - 1, slot + line.mags[o] - 1)
      const [x0, x1] = a.x < b.x ? [a.x, b.x] : [b.x, a.x]
      for (const side of SIDES) {
        const style = cells[o].borders[side]
        if (!style) continue
        const across = side === 'top' || side === 'bottom'
        for (let k = across ? x0 : a.y; k <= (across ? x1 : b.y); k++) {
          const edge = across ? edgeOfSide(k, side === 'top' ? a.y : b.y, side) : edgeOfSide(side === 'left' ? x0 : x1, k, side)
          add(edge, style)
        }
      }
    }
  }
  // 本文を入れる枠の外枠
  for (const b of boxes) {
    const style = b.frame === frame && !b.pad ? doc.paragraphs[b.p].boxes![b.i].border : null
    if (!style) continue
    const p = slotToGrid(doc, frame, b.local, b.slot)
    const q = slotToGrid(doc, frame, b.local + b.lines - 1, b.slot + b.chars - 1)
    const [x0, x1] = p.x < q.x ? [p.x, q.x] : [q.x, p.x]
    for (let x = x0; x <= x1; x++) { add(edgeOfSide(x, p.y, 'top'), style); add(edgeOfSide(x, q.y, 'bottom'), style) }
    for (let y = p.y; y <= q.y; y++) { add(edgeOfSide(x0, y, 'left'), style); add(edgeOfSide(x1, y, 'right'), style) }
  }
  return [...found.values()]
}

/** 余白のある枠の外枠。余白の真ん中に引くので、座標は方眼に乗らない */
export function paddedBoxEdges(doc: JDoc, frame: number): (Edge & { length: number; style: LineStyle })[] {
  return getLayout(doc).boxes.filter((b) => b.frame === frame && b.pad).flatMap((b) => {
    const style = doc.paragraphs[b.p].boxes![b.i].border
    if (!style) return []
    const p = slotToGrid(doc, frame, b.local, b.slot)
    const q = slotToGrid(doc, frame, b.local + b.lines - 1, b.slot + b.chars - 1)
    const [x0, x1] = [Math.min(p.x, q.x) + 0.25, Math.max(p.x, q.x) + 0.75]
    const [y0, y1] = [p.y + 0.25, q.y + 0.75]
    return [
      ...[y0, y1].map((y) => ({ dir: 'h' as const, x: x0, y, length: x1 - x0, style })),
      ...[x0, x1].map((x) => ({ dir: 'v' as const, x, y: y0, length: y1 - y0, style })),
    ]
  })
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

function rotateParagraph(par: Paragraph, mode: WritingMode): Paragraph {
  if (par.boxes) par = { ...par, boxes: par.boxes.map((b) => ({ ...b, paragraphs: b.paragraphs.map((q) => rotateParagraph(q, mode)) })) }
  if (!par.cells.some(hasBorders)) return par
  return { ...par, cells: par.cells.map((c) => (hasBorders(c) ? { ...c, borders: rotate(c.borders, mode) } : c)) }
}

/** 縦書き/横書きの切替。文字に対する罫線の位置関係を保つ */
export function setWritingMode(doc: JDoc, mode: WritingMode): JDoc {
  if (doc.settings.writingMode === mode) return doc
  return {
    ...doc,
    settings: { ...doc.settings, writingMode: mode },
    paragraphs: doc.paragraphs.map((par) => rotateParagraph(par, mode)),
  }
}
