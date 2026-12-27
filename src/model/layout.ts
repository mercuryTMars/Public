import { gridPt, Placer, scaleOf, type Scale } from './scale'
import type { DocSettings, JDoc, Paragraph, Pos } from './types'
import { cannotEndLine, cannotStartLine, isHalf, widthOf } from './text'

/** 行内の位置は「単位」で表す。1マス = 2単位（半角1文字 = 1単位） */
export interface ParagraphLayout {
  lines: { start: number; end: number; rows: number }[]
  /** 文字ごとの位置（単位）、使うマスの数、使っているマスの先頭の桁 */
  cols: number[]
  mags: number[]
  slots: number[]
  /** 大きさの指定が無い文字をこの段落に入れたときのマスの数 */
  mag: number
}

export interface VisualLine {
  p: number
  start: number
  end: number
  cols: number[]
  mags: number[]
  slots: number[]
  isLast: boolean
  /** 属する枠と、枠の中で始まる行の番号（方眼の行） */
  frame: number
  local: number
  /** 段落の1文字が使うマスの数と、この行が使う方眼の行数。大きい文字では2以上になる */
  mag: number
  rows: number
}

/**
 * 枠。文字を流し込む長方形の方眼で、1段組では1ページに1つ、二段組では段ごとに1つある。
 * 段抜きの行は、両方の段を通した別の枠に入る。罫線の座標も枠ごとに数える。
 */
export interface Frame {
  page: number
  /** 0: 上段（横書きは左段）、1: 下段（右段）、'full': 段抜き */
  tier: 0 | 1 | 'full'
  /** ページの先頭から数えた、枠の最初の行の位置 */
  offset: number
  /** 枠に入る行数と、1行の文字数 */
  capacity: number
  chars: number
  /** 実際に入っている行（DocLayout.lines の番号と数） */
  first: number
  n: number
  /** 使っている方眼の行数。大きい文字の行は2行分以上を使う */
  count: number
}

export interface DocLayout {
  lines: VisualLine[]
  firstLine: number[]
  frames: Frame[]
  pageCount: number
}

/** 禁則処理で次の行へ送る文字数の上限。これを超えるなら禁則をあきらめる */
const MAX_PUSH = 6

const parCache = new WeakMap<Paragraph, { key: string; layout: ParagraphLayout }>()
const docCache = new WeakMap<JDoc, DocLayout>()

export function layoutParagraph(par: Paragraph, s: DocSettings, charsPerLine: number): ParagraphLayout {
  const { kinsoku } = s
  const { pitch, leading } = gridPt(s)
  const key = `${charsPerLine}/${kinsoku}/${s.linesPerPage}/${s.fontSizePt}/${pitch}/${leading}`
  const hit = parCache.get(par)
  if (hit?.key === key) return hit.layout

  const { cells } = par
  const max = charsPerLine * 2
  const base = scaleOf(s, par.sizePt, charsPerLine)
  const sizes = new Map<number, Scale>()
  const scaleAt = (i: number): Scale => {
    const { sizePt } = cells[i]
    if (sizePt === undefined) return base
    const hit = sizes.get(sizePt) ?? scaleOf(s, sizePt, charsPerLine)
    sizes.set(sizePt, hit)
    return hit
  }
  const lines: ParagraphLayout['lines'] = []
  const cols: number[] = new Array(cells.length)
  const mags: number[] = new Array(cells.length)
  const slots: number[] = new Array(cells.length)
  let start = 0
  do {
    const placer = new Placer()
    let end = start
    while (end < cells.length) {
      const half = isHalf(cells[end].char)
      const { mag } = scaleAt(end)
      const next = placer.peek(half, mag)
      if (next.end > max) break
      cols[end] = placer.put(half, mag)
      mags[end] = mag
      slots[end++] = next.end / 2 - mag
    }
    if (kinsoku && end < cells.length) {
      let e = end
      const limit = Math.max(start + 1, end - MAX_PUSH)
      while (e > limit && (cannotStartLine(cells[e].char) || cannotEndLine(cells[e - 1].char))) e--
      if (!cannotStartLine(cells[e].char) && !cannotEndLine(cells[e - 1].char)) end = e
    }
    let { rows } = base
    for (let i = start; i < end; i++) rows = Math.max(rows, scaleAt(i).rows)
    lines.push({ start, end, rows })
    start = end
  } while (start < cells.length)

  const layout = { lines, cols, mags, slots, mag: base.mag }
  parCache.set(par, { key, layout })
  return layout
}

export function getLayout(doc: JDoc): DocLayout {
  const hit = docCache.get(doc)
  if (hit) return hit
  const { charsPerLine, linesPerPage, columns } = doc.settings
  const lines: VisualLine[] = []
  const firstLine: number[] = []
  const frames: Frame[] = []
  let page = -1
  let cur = -1

  /** ページの offset 行目から後ろに段を作る */
  const openTiers = (offset: number) => {
    for (let t = 0; t < columns; t++) {
      frames.push({ page, tier: t as 0 | 1, offset, capacity: linesPerPage - offset, chars: charsPerLine, first: 0, n: 0, count: 0 })
    }
  }
  const place = (line: Omit<VisualLine, 'frame' | 'local'>, span: boolean, startsSpan: boolean) => {
    if (span) {
      // 段抜きはページの先頭に置く。前のページに空きがあっても次のページへ送る
      const head = frames[cur]
      if (startsSpan || head.capacity + line.rows > linesPerPage) {
        page++
        cur = frames.push({ page, tier: 'full', offset: 0, capacity: 0, chars: charsPerLine * 2, first: 0, n: 0, count: 0 }) - 1
      }
      frames[cur].capacity += line.rows
    } else {
      if (cur >= 0 && frames[cur].tier === 'full' && cur === frames.length - 1 && frames[cur].capacity < linesPerPage) openTiers(frames[cur].capacity)
      // 大きい文字の行が残りの行数に入りきらなければ、次の段へ送る
      while (cur < 0 || frames[cur].count + line.rows > frames[cur].capacity) {
        if (++cur === frames.length) { page++; openTiers(0) }
      }
    }
    lines.push({ ...line, frame: cur, local: frames[cur].count })
    frames[cur].n++
    frames[cur].count += line.rows
  }

  let previous = false
  doc.paragraphs.forEach((par, p) => {
    const span = columns === 2 && par.span === true
    const chars = span ? charsPerLine * 2 : charsPerLine
    const { lines: rowsOf, ...at } = layoutParagraph(par, doc.settings, chars)
    firstLine.push(lines.length)
    rowsOf.forEach((line, i) =>
      place({ p, ...line, ...at, isLast: i === rowsOf.length - 1 }, span, span && !previous && i === 0),
    )
    // 段抜きの後に本文が続かなくても、残りの場所に段を用意する
    const next = doc.paragraphs[p + 1]
    if (span && !next && frames[cur].capacity < linesPerPage) openTiers(frames[cur].capacity)
    previous = span
  })
  let first = 0
  for (const f of frames) { f.first = first; first += f.n }
  const layout = { lines, firstLine, frames, pageCount: page + 1 }
  docCache.set(doc, layout)
  return layout
}

/** 行の文字が終わる位置（単位） */
export function lineEndUnit(doc: JDoc, line: VisualLine): number {
  if (line.end === line.start) return 0
  return line.cols[line.end - 1] + widthOf(doc.paragraphs[line.p].cells[line.end - 1].char) * line.mags[line.end - 1]
}

export function posToVisual(doc: JDoc, pos: Pos): { line: number; unit: number } {
  const { lines, firstLine } = getLayout(doc)
  let i = firstLine[pos.p]
  while (!lines[i].isLast && (pos.eol ? pos.o > lines[i].end : pos.o >= lines[i].end)) i++
  const line = lines[i]
  return { line: i, unit: pos.o >= line.end ? lineEndUnit(doc, line) : line.cols[pos.o] }
}

/** 画面上の位置に最も近い文字位置。文字のない場所は行末になる（空白は補わない） */
export function visualToPos(doc: JDoc, lineIndex: number, unit: number): Pos {
  const { lines } = getLayout(doc)
  if (lineIndex >= lines.length) {
    const p = doc.paragraphs.length - 1
    return { p, o: doc.paragraphs[p].cells.length }
  }
  const line = lines[Math.max(0, lineIndex)]
  const { cells } = doc.paragraphs[line.p]
  for (let i = line.start; i < line.end; i++) {
    if (unit < line.cols[i] + (widthOf(cells[i].char) * line.mags[i]) / 2) return { p: line.p, o: i }
  }
  return line.isLast ? { p: line.p, o: line.end } : { p: line.p, o: line.end, eol: true }
}

/** 枠の中の行 → DocLayout.lines の番号。行が無ければ -1 */
export function lineIn(doc: JDoc, frame: number, local: number): number {
  const { frames, lines } = getLayout(doc)
  const f = frames[frame]
  if (!f || local < 0 || local >= f.count) return -1
  // 2行分以上を使う行があるので、番号は local 以下になる
  let i = f.first + Math.min(local, f.n - 1)
  while (lines[i].local > local) i--
  return i
}

/** 枠の中の位置に最も近い文字位置。文字のない行では、手前にある最後の行の行末になる */
export function frameToPos(doc: JDoc, frame: number, local: number, unit: number): Pos {
  const line = lineIn(doc, frame, local)
  if (line >= 0) return visualToPos(doc, line, unit)
  const f = getLayout(doc).frames[frame]
  return visualToPos(doc, f.first + f.n - 1, Infinity)
}

/** 行の文字が使い終えたマスの数 */
export const usedSlots = (line: VisualLine) => (line.end === line.start ? 0 : line.slots[line.end - 1] + line.mags[line.end - 1])

/** カーソルのある大きいマス。mid は、半角2文字のマスの真ん中にあるとき */
export function caretBlock(line: VisualLine, o: number): { slot: number; mag: number; mid: boolean } {
  if (o < line.end) return { slot: line.slots[o], mag: line.mags[o], mid: line.cols[o] !== line.slots[o] * 2 }
  return { slot: usedSlots(line), mag: line.mag, mid: false }
}

/** 方眼のマス（行・桁）にある最初の文字。大きい文字は、覆っているどのマスからでも見つかる */
export function cellAt(doc: JDoc, lineIndex: number, slot: number): { p: number; o: number } | null {
  const line = getLayout(doc).lines[lineIndex]
  if (!line) return null
  for (let i = line.start; i < line.end; i++) {
    if (slot >= line.slots[i] && slot < line.slots[i] + line.mags[i]) return { p: line.p, o: i }
  }
  return null
}
