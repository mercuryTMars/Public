import type { JDoc, Paragraph, Pos } from './types'
import { cannotEndLine, cannotStartLine, widthOf } from './text'

/** 行内の位置は「単位」で表す。1マス = 2単位（半角1文字 = 1単位） */
export interface ParagraphLayout {
  lines: { start: number; end: number }[]
  cols: number[]
}

export interface VisualLine {
  p: number
  start: number
  end: number
  cols: number[]
  isLast: boolean
}

export interface DocLayout {
  lines: VisualLine[]
  firstLine: number[]
  pageCount: number
}

/** 禁則処理で次の行へ送る文字数の上限。これを超えるなら禁則をあきらめる */
const MAX_PUSH = 6

const parCache = new WeakMap<Paragraph, { key: string; layout: ParagraphLayout }>()
const docCache = new WeakMap<JDoc, DocLayout>()

export function layoutParagraph(par: Paragraph, charsPerLine: number, kinsoku: boolean): ParagraphLayout {
  const key = `${charsPerLine}/${kinsoku}`
  const hit = parCache.get(par)
  if (hit?.key === key) return hit.layout

  const { cells } = par
  const max = charsPerLine * 2
  const lines: ParagraphLayout['lines'] = []
  const cols: number[] = new Array(cells.length)
  let start = 0
  do {
    let unit = 0
    let end = start
    while (end < cells.length) {
      const w = widthOf(cells[end].char)
      const at = w === 2 && unit % 2 ? unit + 1 : unit
      if (at + w > max) break
      cols[end++] = at
      unit = at + w
    }
    if (kinsoku && end < cells.length) {
      let e = end
      const limit = Math.max(start + 1, end - MAX_PUSH)
      while (e > limit && (cannotStartLine(cells[e].char) || cannotEndLine(cells[e - 1].char))) e--
      if (!cannotStartLine(cells[e].char) && !cannotEndLine(cells[e - 1].char)) end = e
    }
    lines.push({ start, end })
    start = end
  } while (start < cells.length)

  const layout = { lines, cols }
  parCache.set(par, { key, layout })
  return layout
}

export function getLayout(doc: JDoc): DocLayout {
  const hit = docCache.get(doc)
  if (hit) return hit
  const { charsPerLine, linesPerPage, kinsoku } = doc.settings
  const lines: VisualLine[] = []
  const firstLine: number[] = []
  doc.paragraphs.forEach((par, p) => {
    const l = layoutParagraph(par, charsPerLine, kinsoku)
    firstLine.push(lines.length)
    l.lines.forEach(({ start, end }, i) =>
      lines.push({ p, start, end, cols: l.cols, isLast: i === l.lines.length - 1 }),
    )
  })
  const layout = { lines, firstLine, pageCount: Math.ceil(lines.length / linesPerPage) }
  docCache.set(doc, layout)
  return layout
}

/** 行の文字が終わる位置（単位） */
export function lineEndUnit(doc: JDoc, line: VisualLine): number {
  if (line.end === line.start) return 0
  return line.cols[line.end - 1] + widthOf(doc.paragraphs[line.p].cells[line.end - 1].char)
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
    if (unit < line.cols[i] + widthOf(cells[i].char) / 2) return { p: line.p, o: i }
  }
  return line.isLast ? { p: line.p, o: line.end } : { p: line.p, o: line.end, eol: true }
}

/** 方眼のマス（行・桁）にある最初の文字 */
export function cellAt(doc: JDoc, lineIndex: number, slot: number): { p: number; o: number } | null {
  const line = getLayout(doc).lines[lineIndex]
  if (!line) return null
  for (let i = line.start; i < line.end; i++) {
    if (line.cols[i] >> 1 === slot) return { p: line.p, o: i }
  }
  return null
}
