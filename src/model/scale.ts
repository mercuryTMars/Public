import type { DocSettings, Paper } from './types'

const PAPER_MM: Record<Paper, [number, number]> = { A4: [210, 297], B5: [182, 257], A3: [297, 420], B4: [257, 364] }
export const PT_PER_MM = 72 / 25.4

export function paperMm(s: DocSettings) {
  const [w, h] = PAPER_MM[s.paper]
  return s.orientation === 'portrait' ? { w, h } : { w: h, h: w }
}

/** 1マスの文字送りと行送り（pt） */
export function gridPt(s: DocSettings) {
  const { w, h } = paperMm(s)
  const areaW = w - s.marginMm.left - s.marginMm.right
  const areaH = h - s.marginMm.top - s.marginMm.bottom
  const vertical = s.writingMode === 'vertical'
  const gap = s.columns === 2 ? s.columnGapMm : 0
  return {
    pitch: (((vertical ? areaH : areaW) - gap) / (s.charsPerLine * s.columns)) * PT_PER_MM,
    leading: ((vertical ? areaW : areaH) / s.linesPerPage) * PT_PER_MM,
  }
}

/** 1文字が使うマスの数（mag）と、1行が使う行の数（rows） */
export interface Scale { mag: number; rows: number }
const NORMAL: Scale = { mag: 1, rows: 1 }

/**
 * 文字の大きさに必要なマスと行の数。方眼の寸法は変えず、大きい文字は複数のマスを使う。
 * 大きさの指定が無い文字と、本文と同じ大きさの文字は、本文の大きさにかかわらず必ず1マス・1行。
 */
export function scaleOf(s: DocSettings, sizePt: number | undefined, chars = s.charsPerLine): Scale {
  if (sizePt === undefined || sizePt === s.fontSizePt) return NORMAL
  const { pitch, leading } = gridPt(s)
  // 余白が用紙より大きいときなど、方眼が作れない設定では数えない
  if (!(pitch > 0) || !(leading > 0)) return NORMAL
  return {
    mag: Math.min(chars, Math.max(1, Math.ceil(sizePt / (pitch * 1.02)))),
    rows: Math.min(s.linesPerPage, Math.max(1, Math.ceil(sizePt / (leading * 1.001)))),
  }
}

/** 行の中で文字を置ける範囲（マス）。to は含まない */
export type Seg = [from: number, to: number]

/**
 * 文字を方眼に並べる。全角1文字、または同じ大きさの半角2文字が、1つの大きいマス（mag × 2 単位）を使う。
 * put は文字が入る位置（単位）を返す。
 */
export class Placer {
  /** segs: 枠をよけて文字を置ける範囲（マス）。無ければ行の全体。limit: 行の終わり（単位） */
  constructor(private segs?: Seg[], private limit = 0) {}
  /** 使い終えた大きいマスの終わり（単位） */
  end = 0
  /** 半角1文字だけが入っていて、もう1文字入る大きいマスの mag */
  private open = 0
  /** 次の文字が、入りかけのマスの残り半分に入るか */
  joins(half: boolean, mag: number) { return half && this.open === mag }
  /** 次の文字の位置と、その文字のマスが終わる位置 */
  peek(half: boolean, mag: number) {
    if (this.joins(half, mag)) return { at: this.end - mag, end: this.end }
    const at = this.room(mag)
    return { at, end: at + mag * 2 }
  }
  /** 次の大きいマスを置ける位置。枠の手前に入りきらなければ枠の後ろ、どこにも入らなければ行の終わり */
  private room(mag: number): number {
    if (!this.segs) return this.end
    for (const [from, to] of this.segs) {
      const at = Math.max(this.end, from * 2)
      if (at + mag * 2 <= to * 2) return at
    }
    return Math.max(this.end, this.limit)
  }
  /** すでに並んでいる文字の直後から続ける。odd は、大きいマスの後ろ半分にある半角 */
  resume(slot: number, mag: number, half: boolean, odd: boolean) {
    this.end = (slot + mag) * 2
    this.open = half && !odd ? mag : 0
  }
  /** 枠の後ろへ進む */
  skip() {
    this.open = 0
    this.end = (this.segs?.find(([from]) => from * 2 >= this.end)?.[0] ?? this.limit / 2) * 2
  }
  copy(): Placer { return Object.assign(new Placer(), this) }
  put(half: boolean, mag: number): number {
    const { at, end } = this.peek(half, mag)
    this.open = half && !this.joins(half, mag) ? mag : 0
    this.end = end
    return at
  }
}
