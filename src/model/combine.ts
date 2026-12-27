import { mergeBorders, order, replaceParagraph, resized, type EditResult } from './edit'
import { isCombined } from './text'
import { makeCell, type JDoc, type Pos } from './types'

/** 解除の対象。選択範囲がちょうど1つのまとまりか、選択なしでカーソルの隣にあるもの */
export function combinedAt(doc: JDoc, a: Pos, b: Pos): Pos | null {
  const [s, e] = order(a, b)
  if (s.p !== e.p || e.o - s.o > 1) return null
  const { cells } = doc.paragraphs[s.p]
  const at = [s.o, ...(s.o === e.o ? [s.o - 1] : [])].find((o) => isCombined(cells[o]?.char ?? ''))
  return at === undefined ? null : { p: s.p, o: at }
}

/** 範囲の半角2〜4文字を1マスにまとめる（縦中横）。まとめられない範囲なら null */
export function combine(doc: JDoc, a: Pos, b: Pos): EditResult | null {
  const [s, e] = order(a, b)
  if (s.p !== e.p) return null
  const { cells } = doc.paragraphs[s.p]
  const part = cells.slice(s.o, e.o)
  const char = part.map((c) => c.char).join('')
  if (part.length < 2 || part.some((c) => c.char.length !== 1) || !isCombined(char)) return null
  const { group: _, ...first } = part[0]
  const borders = part.map((c) => c.borders).reduce(mergeBorders)
  return {
    doc: replaceParagraph(doc, s.p, { cells: [...cells.slice(0, s.o), { ...first, char, borders }, ...cells.slice(e.o)] }),
    pos: { p: s.p, o: s.o + 1 },
  }
}

/** まとめた文字を元の半角に戻す。ルビ・訓点・罫線は先頭の文字に残す */
export function separate(doc: JDoc, at: Pos): EditResult {
  const { cells } = doc.paragraphs[at.p]
  const [head, ...rest] = [...cells[at.o].char]
  const parts = [{ ...cells[at.o], char: head }, ...rest.map((c) => resized(makeCell(c), cells[at.o].sizePt))]
  return {
    doc: replaceParagraph(doc, at.p, { cells: [...cells.slice(0, at.o), ...parts, ...cells.slice(at.o + 1)] }),
    pos: { p: at.p, o: at.o + parts.length },
  }
}
