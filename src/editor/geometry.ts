import type { DocSettings, JDoc, Paper } from '../model/types'

const PX_PER_MM = 96 / 25.4
const PAPER_MM: Record<Paper, [number, number]> = { A4: [210, 297], B5: [182, 257], A3: [297, 420], B4: [257, 364] }

export function paperMm(s: DocSettings) {
  const [w, h] = PAPER_MM[s.paper]
  return s.orientation === 'portrait' ? { w, h } : { w: h, h: w }
}

/** 用紙と方眼の寸法（CSS px）。cw, ch は用紙上の1マスの幅と高さ */
export function geometry(s: DocSettings) {
  const mm = paperMm(s)
  const width = mm.w * PX_PER_MM
  const height = mm.h * PX_PER_MM
  const left = s.marginMm.left * PX_PER_MM
  const top = s.marginMm.top * PX_PER_MM
  const areaW = width - left - s.marginMm.right * PX_PER_MM
  const areaH = height - top - s.marginMm.bottom * PX_PER_MM
  const vertical = s.writingMode === 'vertical'
  const cols = vertical ? s.linesPerPage : s.charsPerLine
  const rows = vertical ? s.charsPerLine : s.linesPerPage
  const cw = areaW / cols
  const ch = areaH / rows
  return {
    width, height, left, top, areaW, areaH, vertical, cols, rows, cw, ch,
    /** 文字送りと行送り */
    pitch: vertical ? ch : cw,
    leading: vertical ? cw : ch,
    fontPx: (s.fontSizePt * 96) / 72,
  }
}
export type Geometry = ReturnType<typeof geometry>

/** 1マスの寸法に対して文字が大きすぎるときの警告 */
export function fitWarning(s: DocSettings): string | null {
  const g = geometry(s)
  if (g.areaW <= 0 || g.areaH <= 0) return '余白が用紙より大きくなっています。'
  if (g.fontPx > g.pitch * 1.02) return `文字が文字送り（${((g.pitch * 72) / 96).toFixed(1)}pt）より大きく、隣と重なります。`
  if (g.fontPx > g.leading) return `文字が行送り（${((g.leading * 72) / 96).toFixed(1)}pt）より大きく、隣の行と重なります。`
  return null
}

const FONT_STACK = {
  mincho: '"Noto Serif CJK JP","Noto Serif JP","Yu Mincho","YuMincho","Hiragino Mincho ProN","MS Mincho","BIZ UDMincho",serif',
  gothic: '"Noto Sans CJK JP","Noto Sans JP","Yu Gothic","YuGothic","Hiragino Sans","MS Gothic","BIZ UDGothic",sans-serif',
} as const

/** 端末に無いフォントは明朝体で代用する */
export const fontStack = (family: string) =>
  family === 'mincho' || family === 'gothic' ? FONT_STACK[family] : `"${family}",${FONT_STACK.mincho}`

/** ページ内の行・単位範囲 → 本文領域内の長方形（px） */
export function unitRect(g: Geometry, doc: JDoc, line: number, from: number, to: number) {
  const a = (from / 2) * g.pitch
  const len = ((to - from) / 2) * g.pitch
  return g.vertical
    ? { left: (doc.settings.linesPerPage - 1 - line) * g.cw, top: a, width: g.cw, height: len }
    : { left: a, top: line * g.ch, width: len, height: g.ch }
}
