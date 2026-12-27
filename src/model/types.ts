export type LineStyle = 'solid' | 'dashed' | 'double' | 'thick'
export type Side = 'top' | 'bottom' | 'left' | 'right'
export type Borders = Record<Side, LineStyle | null>

/** 本文1文字。全角は1マス、半角は半マスを占める。空マスは char: ''（全角幅） */
export interface Cell {
  char: string
  ruby: string
  okurigana: string
  kaeriten: string
  borders: Borders
}

/** 段落。Enter で区切られる単位。行への分割は layout.ts が計算する */
export interface Paragraph {
  cells: Cell[]
}

export type WritingMode = 'horizontal' | 'vertical'
export type Paper = 'A4' | 'B5' | 'A3' | 'B4'

export interface DocSettings {
  writingMode: WritingMode
  charsPerLine: number
  linesPerPage: number
  kinsoku: boolean
  /** 'mincho'・'gothic'（標準の書体）、または端末のフォント名 */
  fontFamily: string
  fontSizePt: number
  paper: Paper
  orientation: 'portrait' | 'landscape'
  marginMm: { top: number; bottom: number; left: number; right: number }
}

export interface JDoc {
  format: 'jdoc'
  version: 1
  settings: DocSettings
  paragraphs: Paragraph[]
}

/** p: 段落番号、o: 段落内の文字位置。eol: 折り返し位置を前の行の行末として扱う */
export interface Pos {
  p: number
  o: number
  eol?: boolean
}

export const NO_BORDERS: Borders = Object.freeze({ top: null, bottom: null, left: null, right: null })
export const SIDES: Side[] = ['top', 'bottom', 'left', 'right']
export const LINE_STYLES: LineStyle[] = ['solid', 'dashed', 'double', 'thick']

export const makeCell = (char: string): Cell => ({
  char,
  ruby: '',
  okurigana: '',
  kaeriten: '',
  borders: NO_BORDERS,
})
export const EMPTY_CELL: Cell = Object.freeze(makeCell(''))

export const DEFAULT_SETTINGS: DocSettings = {
  writingMode: 'horizontal',
  charsPerLine: 40,
  linesPerPage: 30,
  kinsoku: true,
  fontFamily: 'mincho',
  fontSizePt: 10.5,
  paper: 'A4',
  orientation: 'portrait',
  marginMm: { top: 30, bottom: 30, left: 30, right: 30 },
}

/** 漢文用の書式。行間を広げ、ルビ・送り仮名・返り点を読める大きさで置く。用紙・余白・フォントは変えない */
export const KANBUN_SETTINGS = {
  writingMode: 'vertical', charsPerLine: 20, linesPerPage: 12, fontSizePt: 18,
} as const satisfies Partial<DocSettings>

export const newDoc = (settings: DocSettings = DEFAULT_SETTINGS): JDoc => ({
  format: 'jdoc',
  version: 1,
  settings,
  paragraphs: [{ cells: [] }],
})

export const hasBorders = (c: Cell) => SIDES.some((s) => c.borders[s] !== null)
export const comparePos = (a: Pos, b: Pos) => a.p - b.p || a.o - b.o
