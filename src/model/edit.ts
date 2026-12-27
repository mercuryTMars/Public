import { getLayout, posToVisual } from './layout'
import { isCombined, isHalf, splitChars, widthOf } from './text'
import {
  comparePos, EMPTY_CELL, hasBorders, makeCell, NO_BORDERS,
  type Borders, type Cell, type JDoc, type Paragraph, type Pos,
} from './types'

export interface EditResult {
  doc: JDoc
  pos: Pos
}

const withParagraphs = (doc: JDoc, paragraphs: Paragraph[]): JDoc => ({ ...doc, paragraphs })

export function replaceParagraph(doc: JDoc, p: number, ...next: Paragraph[]): JDoc {
  // 段抜きの指定は、置き換えた先頭の段落が引き継ぐ
  const [first, ...rest] = next
  const kept = doc.paragraphs[p].span ? { ...first, span: true as const } : first
  return withParagraphs(doc, [...doc.paragraphs.slice(0, p), kept, ...rest, ...doc.paragraphs.slice(p + 1)])
}

export const mergeBorders = (a: Borders, b: Borders): Borders =>
  a === NO_BORDERS ? b : b === NO_BORDERS ? a : {
    top: b.top ?? a.top, bottom: b.bottom ?? a.bottom, left: b.left ?? a.left, right: b.right ?? a.right,
  }

const align = (u: number) => u + (u % 2)

/** 1つの段落へ文字を入れる。cells を直接書き換え、次の位置を返す */
function putCells(cells: Cell[], offset: number, added: Cell[], overwrite: boolean, lineStart: number): number {
  let unit = 0
  for (let i = lineStart; i < offset; i++) {
    const w = widthOf(cells[i].char)
    unit = (w === 2 ? align(unit) : unit) + w
  }
  for (const cell of added) {
    const w = widthOf(cell.char)
    const newEnd = (w === 2 ? align(unit) : unit) + w
    const next = cells[offset] as Cell | undefined
    let end = offset
    let borders = cell.borders
    if (overwrite) {
      // 後ろの文字の位置が変わらないよう、重なる文字だけを置き換える
      let v = unit
      while (end < cells.length) {
        const old = cells[end]
        const ow = widthOf(old.char)
        const at = ow === 2 ? align(v) : v
        if (at >= newEnd) break
        borders = mergeBorders(old.borders, borders)
        v = at + ow
        end++
      }
      const pad = v > newEnd && end < cells.length && isHalf(cells[end].char)
      cells.splice(offset, end - offset, { ...cell, borders }, ...(pad ? [makeCell(' ')] : []))
    } else {
      // 空マスには書き込む。文字のあるマスでは後ろへずらす
      const fill = next?.char === '' && !(w === 1 && unit % 2)
      if (fill) borders = mergeBorders(next.borders, borders)
      cells.splice(offset, fill ? 1 : 0, { ...cell, borders })
    }
    offset++
    unit = newEnd
  }
  return offset
}

/** 段落の配列を挿入する。要素の境目が改行になる */
export function insertCells(doc: JDoc, pos: Pos, parts: Cell[][], overwrite: boolean): EditResult {
  const vis = getLayout(doc).lines[posToVisual(doc, pos).line]
  const cells = [...doc.paragraphs[pos.p].cells]
  if (parts.length === 1) {
    const o = putCells(cells, pos.o, parts[0], overwrite, vis.start)
    return { doc: replaceParagraph(doc, pos.p, { cells }), pos: { p: pos.p, o } }
  }
  const tail = cells.splice(pos.o)
  putCells(cells, pos.o, parts[0], false, vis.start)
  // 段抜きの行の途中で改行したときは後ろにも引き継ぎ、行末で改行したときは普通の段落に戻す
  const span = doc.paragraphs[pos.p].span && tail.length > 0 ? { span: true as const } : {}
  const middle = parts.slice(1, -1).map((c) => ({ cells: c, ...span }))
  const last = parts[parts.length - 1]
  return {
    doc: replaceParagraph(doc, pos.p, { cells }, ...middle, { cells: [...last, ...tail], ...span }),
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

export const blank = (c: Cell): Cell => ({ ...(isHalf(c.char) ? makeCell(' ') : EMPTY_CELL), borders: c.borders })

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
  return {
    doc: withParagraphs(doc, [...doc.paragraphs.slice(0, s.p), { ...doc.paragraphs[s.p], cells }, ...doc.paragraphs.slice(e.p + 1)]),
    pos,
  }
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
    p < s.p || p > e.p || !!par.span === on ? par : on ? { ...par, span: true } : { cells: par.cells }))
}

/** プレーンテキスト化。途中の空マスは全角スペース、行末の空マスは捨てる */
export const cellsToText = (parts: Cell[][]): string =>
  parts.map((cells) => {
    let end = cells.length
    while (end > 0 && cells[end - 1].char === '') end--
    return cells.slice(0, end).map((c) => c.char || '　').join('')
  }).join('\n')

export const countChars = (doc: JDoc): number =>
  doc.paragraphs.reduce((n, { cells }) => cells.reduce((m, c) => m + (isCombined(c.char) ? c.char.length : c.char ? 1 : 0), n), 0)
