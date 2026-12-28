import { gridPt, Placer, scaleOf, type Scale, type Seg } from './scale'
import type { Box, DocSettings, JDoc, Paragraph, Pos } from './types'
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
  /** 枠にかかる行だけが持つ。文字を置ける範囲と、最初の文字が入るマス */
  segs?: Seg[]
  home?: number
}

/** 段の中に置いた枠。p の段落の i 番目。lines と chars は、余白（pad: 縦横それぞれの合計のマス数）を含む大きさ */
export interface PlacedBox { p: number; i: number; frame: number; local: number; slot: number; lines: number; chars: number; pad: 0 | 1 }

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
  boxes: PlacedBox[]
  pageCount: number
}

/** 禁則処理で次の行へ送る文字数の上限。これを超えるなら禁則をあきらめる */
const MAX_PUSH = 6

const parCache = new WeakMap<Paragraph, { key: string; layout: ParagraphLayout }>()
const docCache = new WeakMap<JDoc, DocLayout>()

/** 文字ごとの位置を書き込む先 */
type Places = Pick<ParagraphLayout, 'cols' | 'mags' | 'slots'>
const places = (n: number): Places => ({ cols: new Array(n), mags: new Array(n), slots: new Array(n) })

/** 段落の文字の大きさを、使うマスと行の数にして返す */
function scales(par: Paragraph, s: DocSettings, chars: number) {
  const base = scaleOf(s, par.sizePt, chars)
  const sizes = new Map<number, Scale>()
  const at = (i: number): Scale => {
    const { sizePt } = par.cells[i]
    if (sizePt === undefined) return base
    const hit = sizes.get(sizePt) ?? scaleOf(s, sizePt, chars)
    sizes.set(sizePt, hit)
    return hit
  }
  return { base, at }
}

/** 禁則処理で切る位置を前へずらす。ずらせなければ end のまま */
function kinsokuEnd(cells: Paragraph['cells'], first: number, end: number): number {
  let e = end
  const limit = Math.max(first + 1, end - MAX_PUSH)
  while (e > limit && (cannotStartLine(cells[e].char) || cannotEndLine(cells[e - 1].char))) e--
  return !cannotStartLine(cells[e].char) && !cannotEndLine(cells[e - 1].char) ? e : end
}

/** start から1行分を並べる。segs は枠をよけて文字を置ける範囲。1文字も入らなければ null */
function breakLine(
  { cells }: Paragraph, { kinsoku }: DocSettings, { base, at }: ReturnType<typeof scales>,
  chars: number, start: number, out: Places, segs?: Seg[],
): { end: number; rows: number } | null {
  if (start === cells.length) return !segs || segs.some(([a, b]) => b - a >= base.mag) ? { end: start, rows: base.rows } : null
  const max = chars * 2
  const placer = new Placer(segs, max)
  let end = start
  /** 枠で区切られたひと続きの、最初の文字 */
  let first = start
  while (end < cells.length) {
    const half = isHalf(cells[end].char)
    const { mag } = at(end)
    const next = placer.peek(half, mag)
    if (next.end > max) break
    if (end > first && next.at > placer.end) {
      // 枠の手前と後ろの境目も、行の境目と同じように禁則処理をする
      const e = kinsoku ? kinsokuEnd(cells, first, end) : end
      first = e
      if (e < end) {
        end = e
        placer.resume(out.slots[e - 1], out.mags[e - 1], false, false)
        placer.skip()
        continue
      }
    }
    out.cols[end] = placer.put(half, mag)
    out.mags[end] = mag
    out.slots[end++] = next.end / 2 - mag
  }
  if (end === start) return null
  if (kinsoku && end < cells.length) end = kinsokuEnd(cells, first, end)
  let { rows } = base
  for (let i = start; i < end; i++) rows = Math.max(rows, at(i).rows)
  return { end, rows }
}

/** 枠をよける必要の無い段落の行分割 */
export function layoutParagraph(par: Paragraph, s: DocSettings, charsPerLine: number): ParagraphLayout {
  const { pitch, leading } = gridPt(s)
  const key = `${charsPerLine}/${s.kinsoku}/${s.linesPerPage}/${s.fontSizePt}/${pitch}/${leading}`
  const hit = parCache.get(par)
  if (hit?.key === key) return hit.layout

  const sc = scales(par, s, charsPerLine)
  const lines: ParagraphLayout['lines'] = []
  const out = places(par.cells.length)
  let start = 0
  do {
    const { end, rows } = breakLine(par, s, sc, charsPerLine, start, out)!
    lines.push({ start, end, rows })
    start = end
  } while (start < par.cells.length)

  const layout = { lines, ...out, mag: sc.base.mag }
  parCache.set(par, { key, layout })
  return layout
}

/** 枠にかからない範囲。どの枠にもかからない行では undefined */
function freeSegs(boxes: PlacedBox[], local: number, rows: number, chars: number): Seg[] | undefined {
  const hits = boxes.filter((b) => b.local < local + rows && b.local + b.lines > local).sort((a, b) => a.slot - b.slot)
  if (!hits.length) return undefined
  const segs: Seg[] = []
  let from = 0
  for (const b of hits) {
    if (b.slot > from) segs.push([from, b.slot])
    from = Math.max(from, b.slot + b.chars)
  }
  if (from < chars) segs.push([from, chars])
  return segs
}

export function getLayout(doc: JDoc): DocLayout {
  const hit = docCache.get(doc)
  if (hit) return hit
  const { settings } = doc
  const { charsPerLine, linesPerPage, columns } = settings
  const lines: VisualLine[] = []
  const firstLine: number[] = []
  const frames: Frame[] = []
  const boxes: PlacedBox[] = []
  /** 今の段にある枠 */
  let here: PlacedBox[] = []
  let page = -1
  let cur = -1

  /** ページの offset 行目から後ろに段を作る */
  const openTiers = (offset: number) => {
    for (let t = 0; t < columns; t++) {
      frames.push({ page, tier: t as 0 | 1, offset, capacity: linesPerPage - offset, chars: charsPerLine, first: 0, n: 0, count: 0 })
    }
  }
  /** 次の段へ移る。段抜きはページの先頭に置くので、前のページに空きがあっても次のページへ送る */
  const advance = (span: boolean) => {
    here = []
    if (span) {
      page++
      cur = frames.push({ page, tier: 'full', offset: 0, capacity: 0, chars: charsPerLine * 2, first: 0, n: 0, count: 0 }) - 1
      return
    }
    if (cur === frames.length - 1) {
      const head = frames[cur] as Frame | undefined
      if (head?.tier === 'full' && head.capacity < linesPerPage) openTiers(head.capacity)
      else { page++; openTiers(0) }
    }
    cur++
  }
  /** 段抜きの段は、入れた分だけ広がる */
  const limit = () => (frames[cur].tier === 'full' ? linesPerPage : frames[cur].capacity)
  const grow = (rows: number) => { frames[cur].capacity = Math.max(frames[cur].capacity, rows) }
  const place = (line: Omit<VisualLine, 'frame' | 'local'>, local = frames[cur].count) => {
    lines.push({ ...line, frame: cur, local })
    frames[cur].n++
    frames[cur].count = local + line.rows
    grow(frames[cur].count)
  }
  /** 枠を次の行の位置に置く。他の枠と重なるなら後ろへ、段の残りに入らなければ次の段へ送る */
  const seat = (box: Box, p: number, i: number, span: boolean) => {
    const pad: 0 | 1 = box.pad ? 1 : 0
    const size = { lines: Math.min(box.lines + pad, linesPerPage), chars: Math.min(box.chars + pad, frames[cur].chars), pad }
    const slot = Math.min(box.slot, frames[cur].chars - size.chars)
    for (;;) {
      let local = frames[cur].count
      const blocks = (b: PlacedBox) =>
        b.local < local + size.lines && b.local + b.lines > local && b.slot < slot + size.chars && b.slot + b.chars > slot
      for (let b = here.find(blocks); b; b = here.find(blocks)) local = b.local + b.lines
      if (local + size.lines <= limit()) {
        const placed = { p, i, frame: cur, local, slot, ...size }
        here.push(placed)
        boxes.push(placed)
        grow(local + size.lines)
        return
      }
      advance(span)
    }
  }
  /** 枠をよけながら1行ずつ並べる */
  const flow = (par: Paragraph, p: number, chars: number, span: boolean) => {
    const sc = scales(par, settings, chars)
    const out = places(par.cells.length)
    const { mag } = sc.base
    let waiting = (par.boxes ?? []).map((box, i) => ({ box, i })).sort((a, b) => a.box.line - b.box.line)
    let start = 0
    for (let n = 0; ; n++) {
      /** 段落の最後の行になったら、それより後ろの行を指す枠もここに置く */
      let all = false
      let done: { end: number; rows: number } | null = null
      while (!done) {
        for (const w of waiting) if (all || w.box.line <= n) seat(w.box, p, w.i, span)
        waiting = all ? [] : waiting.filter((w) => w.box.line > n)
        let local = frames[cur].count
        let { rows } = sc.base
        let segs: Seg[] | undefined
        while (local + rows <= limit()) {
          segs = freeSegs(here, local, rows, chars)
          const r = breakLine(par, settings, sc, chars, start, out, segs)
          if (r && r.rows <= rows) { done = { end: r.end, rows }; break }
          // 大きい文字が入って行数が増えたら、増えた分の枠もよける。入らなければ1行ずつ後ろへ送る
          if (r) rows = r.rows
          else { local++; rows = sc.base.rows }
        }
        if (!done) { advance(span); continue }
        const isLast = done.end === par.cells.length
        if (isLast && waiting.length) { all = true; done = null; continue }
        const home = segs?.find(([a, b]) => b - a >= mag)?.[0]
        place({ p, start, ...done, ...out, isLast, mag, ...(segs && { segs, home }) }, local)
        start = done.end
        if (isLast) return
      }
    }
  }

  let previous = false
  doc.paragraphs.forEach((par, p) => {
    const span = columns === 2 && par.span === true
    const chars = span ? charsPerLine * 2 : charsPerLine
    firstLine.push(lines.length)
    if (cur < 0 || (span ? !previous : frames[cur].tier === 'full')) advance(span)
    if (par.boxes?.length || here.some((b) => b.local + b.lines > frames[cur].count)) flow(par, p, chars, span)
    else {
      const { lines: rowsOf, ...at } = layoutParagraph(par, settings, chars)
      rowsOf.forEach((line, i) => {
        // 大きい文字の行が残りの行数に入りきらなければ、次の段へ送る
        while (frames[cur].count + line.rows > limit()) advance(span)
        place({ p, ...line, ...at, isLast: i === rowsOf.length - 1 })
      })
    }
    // 段抜きの後に本文が続かなくても、残りの場所に段を用意する
    if (span && p === doc.paragraphs.length - 1 && frames[cur].capacity < linesPerPage) openTiers(frames[cur].capacity)
    previous = span
  })
  let first = 0
  for (const f of frames) { f.first = first; first += f.n }
  const layout = { lines, firstLine, frames, boxes, pageCount: page + 1 }
  docCache.set(doc, layout)
  return layout
}

/** 枠が覆っているマスか */
export const inBox = (doc: JDoc, frame: number, local: number, slot: number): boolean =>
  getLayout(doc).boxes.some((b) =>
    b.frame === frame && local >= b.local && local < b.local + b.lines && slot >= b.slot && slot < b.slot + b.chars)

/** 行の文字が終わる位置（単位） */
export function lineEndUnit(doc: JDoc, line: VisualLine): number {
  if (line.end === line.start) return (line.home ?? 0) * 2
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

/** 段の中の行 → DocLayout.lines の番号。行が無ければ -1。枠をよけて空いた場所にも行は無い */
export function lineIn(doc: JDoc, frame: number, local: number): number {
  const { frames, lines } = getLayout(doc)
  const f = frames[frame]
  if (!f || !f.n || local < 0 || local >= f.count) return -1
  // 2行分以上を使う行や、枠をよけて空いた場所があるので、番号は local 以下になる
  let i = f.first + Math.min(local, f.n - 1)
  while (i > f.first && lines[i].local > local) i--
  return lines[i].local <= local && local < lines[i].local + lines[i].rows ? i : -1
}

/** 段の中の位置に最も近い文字位置。文字のない行では、手前にある最後の行の行末になる */
export function frameToPos(doc: JDoc, frame: number, local: number, unit: number): Pos {
  const line = lineIn(doc, frame, local)
  if (line >= 0) return visualToPos(doc, line, unit)
  const { frames, lines } = getLayout(doc)
  const f = frames[frame]
  let i = f.first + f.n - 1
  while (i > f.first && lines[i].local > local) i--
  return visualToPos(doc, i, Infinity)
}

/** 行の文字が使い終えたマスの数 */
export const usedSlots = (line: VisualLine) => (line.end === line.start ? line.home ?? 0 : line.slots[line.end - 1] + line.mags[line.end - 1])

/** 行の文字の後ろに残っている、大きいマスの先頭。枠の場所は含まない */
export function restSlots(line: VisualLine, chars: number): number[] {
  const placer = new Placer(line.segs, chars * 2)
  if (line.end > line.start) placer.resume(line.slots[line.end - 1], line.mags[line.end - 1], false, false)
  const out: number[] = []
  while (placer.peek(false, line.mag).end <= chars * 2) out.push(placer.put(false, line.mag) / 2)
  return out
}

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
