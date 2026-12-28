import { ensureLine } from './borders'
import { addBox, removeBox } from './edit'
import { getLayout, type PlacedBox } from './layout'
import { gridPt, paperMm, PT_PER_MM } from './scale'
import type { Box, DocSettings, JDoc, Paragraph } from './types'

/** 段落 p に付いた i 番目の枠 */
export interface BoxRef { p: number; i: number }

export type BoxPatch = Partial<Pick<Box, 'slot' | 'lines' | 'chars' | 'border'>> & { pad?: boolean }

export const sameBox = (a: BoxRef | null, b: BoxRef | null) => a === b || (!!a && !!b && a.p === b.p && a.i === b.i)

export const placedBox = (doc: JDoc, at: BoxRef): PlacedBox | undefined => getLayout(doc).boxes.find((b) => sameBox(b, at))

const cache = new WeakMap<Box, { settings: DocSettings; lines: number; chars: number; doc: JDoc }>()

/**
 * 枠の中身を1つの文書として取り出す。編集・流し込み・描画に本文と同じ処理を使うため。
 * 文字数と行数は枠の大きさ、余白は1マスの寸法が本文と同じになる値にする。
 * 枠に入りきらない文字は、この文書の2ページ目以降になる。
 */
export function boxDoc(doc: JDoc, { p, i, pad, ...outer }: PlacedBox): JDoc {
  const [lines, chars] = [outer.lines - pad, outer.chars - pad]
  const box = doc.paragraphs[p].boxes![i]
  const { settings } = doc
  const hit = cache.get(box)
  if (hit?.settings === settings && hit.lines === lines && hit.chars === chars) return hit.doc
  const { w, h } = paperMm(settings)
  const { pitch, leading } = gridPt(settings)
  const [along, across] = [(pitch * chars) / PT_PER_MM, (leading * lines) / PT_PER_MM]
  const vertical = settings.writingMode === 'vertical'
  const inner: JDoc = {
    ...doc,
    settings: {
      ...settings, columns: 1, charsPerLine: chars, linesPerPage: lines,
      marginMm: { top: 0, left: 0, right: w - (vertical ? across : along), bottom: h - (vertical ? along : across) },
    },
    paragraphs: box.paragraphs,
  }
  cache.set(box, { settings, lines, chars, doc: inner })
  return inner
}

/** 編集した中身を枠に戻す */
export const putBox = (doc: JDoc, { p, i }: BoxRef, paragraphs: Paragraph[]): JDoc => ({
  ...doc,
  paragraphs: doc.paragraphs.map((par, n) =>
    (n === p ? { ...par, boxes: par.boxes!.map((b, k) => (k === i ? { ...b, paragraphs } : b)) } : par)),
})

/** 枠の大きさ・線・余白を変える */
export function editBox(doc: JDoc, { p, i }: BoxRef, patch: BoxPatch): JDoc {
  const change = (b: Box): Box => {
    const { pad, ...rest } = { ...b, ...patch }
    return pad ? { ...rest, pad: true } : rest
  }
  return {
    ...doc,
    paragraphs: doc.paragraphs.map((par, n) => (n !== p ? par : { ...par, boxes: par.boxes!.map((b, k) => (k === i ? change(b) : b)) })),
  }
}

/** 段の中の行と桁 */
export interface BoxPlace { frame: number; local: number; slot: number }

/**
 * 枠を別の場所へ移す。移した先の行の段落に付け直す。
 * 文字のない場所へ移すときは、罫線と同じように、そこまで空の段落を補う。
 */
export function moveBox(doc: JDoc, at: BoxRef, { frame, local, slot }: BoxPlace): { doc: JDoc; at: BoxRef } {
  const box = doc.paragraphs[at.p].boxes![at.i]
  let rest = removeBox(doc, at.p, at.i)
  // 枠を外すとページが減って、移す先の段が無くなることがある。そのときは最後の行に付ける
  if (getLayout(rest).frames[frame]) rest = ensureLine(rest, frame, local)
  const { lines, frames, firstLine } = getLayout(rest)
  const f = frames[frame] as (typeof frames)[number] | undefined
  const own = f ? lines.slice(f.first, f.first + f.n) : []
  const k = own.findIndex((l) => l.local + l.rows > local)
  const line = !f ? lines.length - 1 : k >= 0 ? f.first + k : Math.max(0, f.first + f.n - 1)
  const { p } = lines[line]
  const i = rest.paragraphs[p].boxes?.length ?? 0
  return { doc: addBox(rest, p, { ...box, line: line - firstLine[p], slot }), at: { p, i } }
}

/** 枠に入りきらない文字の数。inner は boxDoc で取り出した文書 */
export function overflowOf(inner: JDoc): number {
  const { lines, frames } = getLayout(inner)
  return lines.slice(frames[0].n).reduce((n, l) =>
    n + inner.paragraphs[l.p].cells.slice(l.start, l.end).filter((c) => c.char).length, 0)
}

/** 文字のあふれている枠の数 */
export const countOverflowing = (doc: JDoc): number =>
  getLayout(doc).boxes.filter((b) => overflowOf(boxDoc(doc, b)) > 0).length
