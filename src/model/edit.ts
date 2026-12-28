import { getLayout, posToVisual, type VisualLine } from './layout'
import { Placer, scaleOf } from './scale'
import { isCombined, isHalf, splitChars, widthOf } from './text'
import {
  allParagraphs, comparePos, EMPTY_CELL, hasBorders, makeCell, NO_BORDERS,
  type Borders, type Box, type Cell, type JDoc, type Paragraph, type Pos,
} from './types'

export interface EditResult {
  doc: JDoc
  pos: Pos
}

const withParagraphs = (doc: JDoc, paragraphs: Paragraph[]): JDoc => ({ ...doc, paragraphs })

/** 段落の、本文以外の指定（段抜き・文字の大きさ）。枠は1つしか無いものなので、写さない */
const styleOf = ({ cells: _, boxes: _b, ...style }: Paragraph): Omit<Paragraph, 'cells' | 'boxes'> => style

/** 段落に付いた枠を入れ替える。無くなれば項目ごと外す */
export function withBoxes({ boxes: _, ...par }: Paragraph, boxes: Box[]): Paragraph {
  return boxes.length ? { ...par, boxes } : par
}

export function replaceParagraph(doc: JDoc, p: number, ...next: Paragraph[]): JDoc {
  // 段抜き・文字の大きさ・枠は、置き換えた先頭の段落が引き継ぐ
  const [first, ...rest] = next
  const { boxes } = doc.paragraphs[p]
  const kept = { ...styleOf(doc.paragraphs[p]), ...(boxes && { boxes }), ...first }
  return withParagraphs(doc, [...doc.paragraphs.slice(0, p), kept, ...rest, ...doc.paragraphs.slice(p + 1)])
}

export const mergeBorders = (a: Borders, b: Borders): Borders =>
  a === NO_BORDERS ? b : b === NO_BORDERS ? a : {
    top: b.top ?? a.top, bottom: b.bottom ?? a.bottom, left: b.left ?? a.left, right: b.right ?? a.right,
  }

/** 文字の大きさを決め直す。undefined なら指定を外す */
export function resized(cell: Cell, sizePt: number | undefined): Cell {
  if (cell.sizePt === sizePt) return cell
  const { sizePt: _, ...rest } = cell
  return sizePt === undefined ? rest : { ...rest, sizePt }
}

/** 1つの段落へ文字を入れる。cells を直接書き換え、次の位置を返す */
function putCells(cells: Cell[], offset: number, added: Cell[], overwrite: boolean, line: VisualLine, chars: number, magOf: (c: Cell) => number): number {
  const placer = new Placer(line.segs, chars * 2)
  const prev = offset - 1
  if (prev >= line.start) placer.resume(line.slots[prev], line.mags[prev], isHalf(cells[prev].char), line.cols[prev] !== line.slots[prev] * 2)
  // 同じ大きさの文字に挟まれた位置に入れた文字は、その大きさに揃える。端に入れた文字は段落の大きさになる
  const between = offset > 0 && cells[offset - 1].sizePt === cells[offset]?.sizePt ? cells[offset]?.sizePt : undefined
  for (const plain of added) {
    const next = cells[offset] as Cell | undefined
    // 置き換える文字があれば、その大きさを引き継ぐ
    const replaced = next && (overwrite || next.char === '') ? next.sizePt : between
    const cell = resized(plain, plain.sizePt ?? replaced)
    const half = isHalf(cell.char)
    const w = widthOf(cell.char) * magOf(cell)
    const joins = placer.joins(half, magOf(cell))
    const before = placer.copy()
    const start = placer.put(half, magOf(cell))
    const newEnd = start + w
    let end = offset
    let borders = cell.borders
    if (overwrite) {
      // 後ろの文字の位置が変わらないよう、重なる文字だけを置き換える
      let v = 0
      while (end < cells.length) {
        const old = cells[end]
        const at = before.peek(isHalf(old.char), magOf(old)).at
        if (at >= newEnd) break
        before.put(isHalf(old.char), magOf(old))
        borders = mergeBorders(old.borders, borders)
        v = at + widthOf(old.char) * magOf(old)
        end++
      }
      const pad = v > newEnd && end < cells.length && isHalf(cells[end].char)
      cells.splice(offset, end - offset, { ...cell, borders }, ...(pad ? [resized(makeCell(' '), cell.sizePt)] : []))
    } else {
      // 空マスには書き込む。文字のあるマスでは後ろへずらす
      const fill = next?.char === '' && !joins
      if (fill) borders = mergeBorders(next.borders, borders)
      cells.splice(offset, fill ? 1 : 0, { ...cell, borders })
    }
    offset++
  }
  return offset
}

/** 段落の中の何行目か */
export const lineOf = (doc: JDoc, pos: Pos) => posToVisual(doc, pos).line - getLayout(doc).firstLine[pos.p]

/** 段落の配列を挿入する。要素の境目が改行になる */
export function insertCells(doc: JDoc, pos: Pos, parts: Cell[][], overwrite: boolean): EditResult {
  const vis = getLayout(doc).lines[posToVisual(doc, pos).line]
  const par = doc.paragraphs[pos.p]
  const cells = [...par.cells]
  const chars = getLayout(doc).frames[vis.frame].chars
  const magOf = (c: Cell) => scaleOf(doc.settings, c.sizePt ?? par.sizePt, chars).mag
  if (parts.length === 1) {
    const o = putCells(cells, pos.o, parts[0], overwrite, vis, chars, magOf)
    return { doc: replaceParagraph(doc, pos.p, { cells }), pos: { p: pos.p, o } }
  }
  const tail = cells.splice(pos.o)
  putCells(cells, pos.o, parts[0], false, vis, chars, magOf)
  // 段抜きや大きい文字の行の途中で改行したときは後ろにも引き継ぎ、行末で改行したときは普通の段落に戻す
  const style = tail.length > 0 ? styleOf(doc.paragraphs[pos.p]) : {}
  const middle = parts.slice(1, -1).map((c) => ({ cells: c, ...style }))
  const last = parts[parts.length - 1]
  // 改行した位置より後ろの行にある枠は、後ろの本文に付いていく
  const n = lineOf(doc, pos)
  const moves = (b: Box) => tail.length > 0 && (b.line > n || (b.line === n && pos.o === vis.start))
  const boxes = par.boxes ?? []
  return {
    doc: withParagraphs(doc, [
      ...doc.paragraphs.slice(0, pos.p),
      withBoxes({ ...styleOf(par), cells }, boxes.filter((b) => !moves(b))), ...middle,
      withBoxes({ cells: [...last, ...tail], ...style }, boxes.filter(moves).map((b) => ({ ...b, line: b.line - n }))),
      ...doc.paragraphs.slice(pos.p + 1),
    ]),
    pos: { p: pos.p + parts.length - 1, o: last.length },
  }
}

export const textToCells = (text: string): Cell[][] =>
  text.split(/\r\n|\r|\n/).map((line) => splitChars(line).map(makeCell))

export const insertText = (doc: JDoc, pos: Pos, text: string, overwrite: boolean) =>
  insertCells(doc, pos, textToCells(text), overwrite)

export const order = (a: Pos, b: Pos): [Pos, Pos] => (comparePos(a, b) <= 0 ? [a, b] : [b, a])

export function sliceRange(doc: JDoc, a: Pos, b: Pos): Cell[][] {
  const [s, e] = order(a, b)
  return doc.paragraphs.slice(s.p, e.p + 1).map(({ cells }, i) =>
    cells.slice(i === 0 ? s.o : 0, i === e.p - s.p ? e.o : undefined),
  )
}

export const blank = (c: Cell): Cell =>
  resized({ ...(isHalf(c.char) ? makeCell(' ') : EMPTY_CELL), borders: c.borders }, c.sizePt)

/** 範囲内のすべての文字を変換する */
export function mapRange(doc: JDoc, a: Pos, b: Pos, fn: (c: Cell) => Cell): JDoc {
  const [s, e] = order(a, b)
  return withParagraphs(doc, doc.paragraphs.map((par, p) => {
    if (p < s.p || p > e.p) return par
    const from = p === s.p ? s.o : 0
    const to = p === e.p ? e.o : par.cells.length
    return from >= to ? par : { ...par, cells: par.cells.map((c, i) => (i >= from && i < to ? fn(c) : c)) }
  }))
}

/** 範囲の削除。上書きモードでは位置を保って空白にする */
export function deleteRange(doc: JDoc, a: Pos, b: Pos, overwrite: boolean): EditResult {
  const [s, e] = order(a, b)
  const pos = { p: s.p, o: s.o }
  if (overwrite) return { doc: mapRange(doc, s, e, blank), pos }
  const cells = [...doc.paragraphs[s.p].cells.slice(0, s.o), ...doc.paragraphs[e.p].cells.slice(e.o)]
  // 空の段落とつなぐときは、文字のある側の指定（段抜き・文字の大きさ）を残す
  const style = styleOf(doc.paragraphs[doc.paragraphs[s.p].cells.length ? s.p : e.p])
  const joined = (boxes: Box[]) =>
    withParagraphs(doc, [...doc.paragraphs.slice(0, s.p), withBoxes({ ...style, cells }, boxes), ...doc.paragraphs.slice(e.p + 1)])
  // 前後の段落に付いた枠は、つないだ段落の近い行に残す
  const kept = doc.paragraphs[s.p].boxes ?? []
  const moved = e.p > s.p ? doc.paragraphs[e.p].boxes : undefined
  const next = joined(kept)
  if (!moved) return { doc: next, pos }
  const shift = lineOf(next, pos)
  const from = lineOf(doc, e)
  return { doc: joined([...kept, ...moved.map((b) => ({ ...b, line: shift + Math.max(0, b.line - from) }))]), pos }
}

export function backspace(doc: JDoc, { p, o }: Pos, overwrite: boolean): EditResult {
  if (o === 0) {
    if (p === 0) return { doc, pos: { p, o } }
    const prev = { p: p - 1, o: doc.paragraphs[p - 1].cells.length }
    return overwrite ? { doc, pos: prev } : deleteRange(doc, prev, { p, o }, false)
  }
  const { cells } = doc.paragraphs[p]
  const cell = cells[o - 1]
  const next = cells[o] as Cell | undefined
  // 罫線付きの欄の末尾では、枠を縮めずに文字だけ消す（空マスへの入力の逆操作）
  const keep = overwrite ? next !== undefined || hasBorders(cell) : hasBorders(cell) && (!next || next.char === '')
  if (!keep) return deleteRange(doc, { p, o: o - 1 }, { p, o }, false)
  const nextCells = cells.map((c, i) => (i === o - 1 ? blank(c) : c))
  return { doc: replaceParagraph(doc, p, { cells: nextCells }), pos: { p, o: o - 1 } }
}

export function deleteForward(doc: JDoc, { p, o }: Pos, overwrite: boolean): EditResult {
  const { cells } = doc.paragraphs[p]
  if (o < cells.length) return deleteRange(doc, { p, o }, { p, o: o + 1 }, overwrite)
  if (overwrite || p === doc.paragraphs.length - 1) return { doc, pos: { p, o } }
  return deleteRange(doc, { p, o }, { p: p + 1, o: 0 }, false)
}

/** 改行。上書きモードでは段落を分割せず次の段落の先頭へ移る */
export function enter(doc: JDoc, pos: Pos, overwrite: boolean): EditResult {
  if (!overwrite) return insertCells(doc, pos, [[], []], false)
  const p = pos.p + 1
  return {
    doc: p < doc.paragraphs.length ? doc : withParagraphs(doc, [...doc.paragraphs, { cells: [] }]),
    pos: { p, o: 0 },
  }
}

/** 範囲にかかる段落の段抜きを切り替える */
export function setSpan(doc: JDoc, a: Pos, b: Pos, on: boolean): JDoc {
  const [s, e] = order(a, b)
  return withParagraphs(doc, doc.paragraphs.map((par, p) =>
    p < s.p || p > e.p || !!par.span === on ? par : on ? { ...par, span: true } : without(par, 'span')))
}

function without(par: Paragraph, key: 'span' | 'sizePt'): Paragraph {
  const next = { ...par }
  delete next[key]
  return next
}

/** 範囲にかかる段落の文字の大きさを変える。null で文書の文字サイズに戻す */
export function setSize(doc: JDoc, a: Pos, b: Pos, sizePt: number | null): JDoc {
  const [s, e] = order(a, b)
  // 行末の改行まで選んだだけの次の段落には広げない
  const last = e.p > s.p && e.o === 0 ? e.p - 1 : e.p
  const value = sizePt === null || sizePt === doc.settings.fontSizePt ? undefined : sizePt
  if (doc.paragraphs.slice(s.p, last + 1).every((par) => par.sizePt === value)) return doc
  return withParagraphs(doc, doc.paragraphs.map((par, p) =>
    p < s.p || p > last || par.sizePt === value ? par : value === undefined ? without(par, 'sizePt') : { ...par, sizePt: value }))
}

/** 範囲の文字だけ大きさを変える。null で行の大きさに戻す */
export const setCharSize = (doc: JDoc, a: Pos, b: Pos, sizePt: number | null): JDoc => {
  const [s, e] = order(a, b)
  const parts = sliceRange(doc, s, e)
  // 行の大きさと同じなら、指定を持たせない
  const wanted = (p: number) => (sizePt === null || sizePt === (doc.paragraphs[p].sizePt ?? doc.settings.fontSizePt) ? undefined : sizePt)
  if (parts.every((cells, i) => cells.every((c) => c.sizePt === wanted(s.p + i)))) return doc
  return withParagraphs(doc, doc.paragraphs.map((par, p) => (p < s.p || p > e.p ? par : {
    ...par, cells: par.cells.map((c, o) => ((p > s.p || o >= s.o) && (p < e.p || o < e.o) ? resized(c, wanted(p)) : c)),
  })))
}

/** プレーンテキスト化。途中の空マスは全角スペース、行末の空マスは捨てる */
export const cellsToText = (parts: Cell[][]): string =>
  parts.map((cells) => {
    let end = cells.length
    while (end > 0 && cells[end - 1].char === '') end--
    return cells.slice(0, end).map((c) => c.char || '　').join('')
  }).join('\n')

export const countChars = (doc: JDoc): number =>
  allParagraphs(doc).reduce((n, { cells }) => cells.reduce((m, c) => m + (isCombined(c.char) ? c.char.length : c.char ? 1 : 0), n), 0)

/** 段落の枠を1つ加える */
export const addBox = (doc: JDoc, p: number, box: Box): JDoc =>
  withParagraphs(doc, doc.paragraphs.map((par, i) => (i === p ? { ...par, boxes: [...(par.boxes ?? []), box] } : par)))

export const removeBox = (doc: JDoc, p: number, i: number): JDoc =>
  withParagraphs(doc, doc.paragraphs.map((par, n) => (n === p ? withBoxes(par, (par.boxes ?? []).filter((_, k) => k !== i)) : par)))
