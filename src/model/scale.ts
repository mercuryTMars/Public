import type { DocSettings, Paper } from './types'

const PAPER_MM: Record<Paper, [number, number]> = { A4: [210, 297], B5: [182, 257], A3: [297, 420], B4: [257, 364] }
const PT_PER_MM = 72 / 25.4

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

/**
 * 文字を方眼に並べる。全角1文字、または同じ大きさの半角2文字が、1つの大きいマス（mag × 2 単位）を使う。
 * put は文字が入る位置（単位）を返す。
 */
export class Placer {
  /** 使い終えた大きいマスの終わり（単位） */
  end = 0
  /** 半角1文字だけが入っていて、もう1文字入る大きいマスの mag */
  private open = 0
  /** 次の文字が、入りかけのマスの残り半分に入るか */
  joins(half: boolean, mag: number) { return half && this.open === mag }
  /** 次の文字の位置と、その文字のマスが終わる位置 */
  peek(half: boolean, mag: number) {
    return this.joins(half, mag) ? { at: this.end - mag, end: this.end } : { at: this.end, end: this.end + mag * 2 }
  }
  copy(): Placer { return Object.assign(new Placer(), this) }
  put(half: boolean, mag: number): number {
    const { at, end } = this.peek(half, mag)
    this.open = half && !this.joins(half, mag) ? mag : 0
    this.end = end
    return at
  }
}
