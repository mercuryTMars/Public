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
  /** 属する枠と、枠の中での行番号 */
  frame: number
  local: number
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
  const { charsPerLine, linesPerPage, columns, kinsoku } = doc.settings
  const lines: VisualLine[] = []
  const firstLine: number[] = []
  const frames: Frame[] = []
  let page = -1
  let cur = -1

  /** ページの offset 行目から後ろに段を作る */
  const openTiers = (offset: number) => {
    for (let t = 0; t < columns; t++) {
      frames.push({ page, tier: t as 0 | 1, offset, capacity: linesPerPage - offset, chars: charsPerLine, first: 0, count: 0 })
    }
  }
  const place = (line: Omit<VisualLine, 'frame' | 'local'>, span: boolean, startsSpan: boolean) => {
    if (span) {
      // 段抜きはページの先頭に置く。前のページに空きがあっても次のページへ送る
      const head = frames[cur]
      if (startsSpan || head.capacity === linesPerPage) {
        page++
        cur = frames.push({ page, tier: 'full', offset: 0, capacity: 0, chars: charsPerLine * 2, first: 0, count: 0 }) - 1
      }
      frames[cur].capacity++
    } else {
      if (cur >= 0 && frames[cur].tier === 'full' && cur === frames.length - 1 && frames[cur].capacity < linesPerPage) openTiers(frames[cur].capacity)
      while (cur < 0 || frames[cur].count === frames[cur].capacity) {
        if (++cur === frames.length) { page++; openTiers(0) }
      }
    }
    lines.push({ ...line, frame: cur, local: frames[cur].count++ })
  }

  let previous = false
  doc.paragraphs.forEach((par, p) => {
    const span = columns === 2 && par.span === true
    const l = layoutParagraph(par, span ? charsPerLine * 2 : charsPerLine, kinsoku)
    firstLine.push(lines.length)
    l.lines.forEach(({ start, end }, i) =>
      place({ p, start, end, cols: l.cols, isLast: i === l.lines.length - 1 }, span, span && !previous && i === 0),
    )
    // 段抜きの後に本文が続かなくても、残りの場所に段を用意する
    const next = doc.paragraphs[p + 1]
    if (span && !next && frames[cur].capacity < linesPerPage) openTiers(frames[cur].capacity)
    previous = span
  })
  let first = 0
  for (const f of frames) { f.first = first; first += f.count }
  const layout = { lines, firstLine, frames, pageCount: page + 1 }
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

/** 枠の中の行 → DocLayout.lines の番号。行が無ければ -1 */
export function lineIn(doc: JDoc, frame: number, local: number): number {
  const f = getLayout(doc).frames[frame]
  return f && local < f.count ? f.first + local : -1
}

/** 枠の中の位置に最も近い文字位置。文字のない行では、手前にある最後の行の行末になる */
export function frameToPos(doc: JDoc, frame: number, local: number, unit: number): Pos {
  const line = lineIn(doc, frame, local)
  if (line >= 0) return visualToPos(doc, line, unit)
  const f = getLayout(doc).frames[frame]
  return visualToPos(doc, f.first + f.count - 1, Infinity)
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
